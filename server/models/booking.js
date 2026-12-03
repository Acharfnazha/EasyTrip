import db, { escapeLike } from "../utils/database.js";
import config from "../config.js";
import * as Credit from "./credit.js";
import * as Discount from "./discount.js";
import * as Wallet from "./provider-wallet.js";
import * as Invoice from "./invoice.js";
import { applyPercent, bestDiscount } from "../utils/discounts.js";
import { reference } from "../utils/secrets.js";
import { holdExpiry } from "../utils/hold-expiry.js";

export const ACTIVE = "('pending','confirmed','completed')";

const BOOKING_COLUMNS = `
  b.booking_id, b.reference, b.user_id, b.acc_id, b.provider_id, b.travelers, b.subtotal_price, b.total_price,
  b.discount_percent, b.status, b.payment_status, b.special_requests, b.expires_at, b.decision_note,
  b.decided_at, b.completed_at, b.created_at,
  DATE_FORMAT(b.start_date, '%Y-%m-%d') AS start_date,
  DATE_FORMAT(b.end_date, '%Y-%m-%d') AS end_date,
  DATEDIFF(b.end_date, b.start_date) AS nights,
  a.name AS stay_name, a.type AS stay_type, a.image, a.image_alt, a.cancellation_policy,
  a.check_in_time, a.check_out_time,
  d.name AS dest_name, d.country,
  u.first_name, u.last_name, u.email,
  pp.business_name AS provider_name, pu.email AS provider_email, pu.first_name AS provider_first_name,
  i.invoice_id, i.invoice_number,
  r.rating AS review_rating,
  (SELECT -t.amount FROM credit_transactions t
   WHERE t.booking_id = b.booking_id AND t.type = 'booking' LIMIT 1) AS paid_with_credit`;

const BOOKING_JOINS = `
  FROM bookings b
  JOIN accommodations a ON a.acc_id = b.acc_id
  JOIN destinations d ON d.dest_id = a.dest_id
  JOIN users u ON u.user_id = b.user_id
  LEFT JOIN provider_profiles pp ON pp.user_id = b.provider_id
  LEFT JOIN users pu ON pu.user_id = b.provider_id
  LEFT JOIN invoices i ON i.booking_id = b.booking_id
  LEFT JOIN reviews r ON r.booking_id = b.booking_id`;

async function inTransaction(work) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    if (result && result.problem) await connection.rollback();
    else await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export function providerShare(total) {
  const cents = Wallet.toCents(total);
  return Wallet.fromCents(Math.round((cents * (100 - config.commissionPercent)) / 100));
}

async function pendingEarning(connection, bookingId) {
  const [[row]] = await connection.execute(
    "SELECT pending_change FROM provider_transactions WHERE once_key = ?", [`earning_pending:${bookingId}`]);
  return row ? Wallet.fromCents(Wallet.toCents(row.pending_change)) : null;
}

export async function createWithCredit(booking) {
  return inTransaction(async (connection) => {
    const [stays] = await connection.execute(
      `SELECT a.type, a.price, a.max_guests, a.provider_id, a.price * CAST(? AS UNSIGNED) AS subtotal
       FROM accommodations a
       LEFT JOIN provider_profiles p ON p.user_id = a.provider_id
       LEFT JOIN users pu ON pu.user_id = a.provider_id
       WHERE a.acc_id = ? AND a.status = 'published'
         AND (a.provider_id IS NULL OR (p.status = 'approved' AND pu.status = 'active' AND pu.role = 'provider'))
       FOR UPDATE`,
      [booking.nights, booking.accId]
    );
    if (stays.length === 0) return { problem: "no-stay" };
    const stay = stays[0];
    if (booking.travelers > stay.max_guests) return { problem: "too-many-guests", maxGuests: stay.max_guests };
    if (stay.provider_id && stay.provider_id === booking.userId) return { problem: "own-listing" };

    const [same] = await connection.execute(
      `SELECT COUNT(*) AS n FROM bookings WHERE user_id = ? AND acc_id = ? AND start_date = ? AND end_date = ?
       AND status IN ('pending','confirmed')`,
      [booking.userId, booking.accId, booking.startDate, booking.endDate]
    );
    if (same[0].n > 0) return { problem: "duplicate" };

    const [taken] = await connection.execute(
      `SELECT COUNT(*) AS total FROM bookings
       WHERE acc_id = ? AND status IN ${ACTIVE} AND start_date < ? AND end_date > ?`,
      [booking.accId, booking.endDate, booking.startDate]
    );
    if (taken[0].total > 0) return { problem: "dates-taken" };

    const discounts = await Discount.findCurrentFor(booking.userId, booking.today, connection);
    const discount = bestDiscount(discounts, { kind: "stay", type: stay.type, id: booking.accId });
    const subtotal = Number(stay.subtotal).toFixed(2);
    const total = discount ? applyPercent(subtotal, discount.percent) : subtotal;

    const payment = await Credit.pay(connection, booking.userId, total);
    if (!payment.paid) return { problem: "no-credit", total, credit: payment.credit };

    const expires = holdExpiry(booking.startDate);
    const ref = reference("ETB");
    const [created] = await connection.execute(
      `INSERT INTO bookings (reference, user_id, acc_id, provider_id, start_date, end_date, travelers, special_requests,
         subtotal_price, total_price, discount_percent, payment_status, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'held', ?)`,
      [ref, booking.userId, booking.accId, stay.provider_id, booking.startDate, booking.endDate, booking.travelers,
       booking.specialRequests || null, subtotal, total, discount ? discount.percent : null, expires]
    );
    await Credit.addRow(connection, {
      userId: booking.userId, type: "booking", amount: "-" + total, balanceAfter: payment.credit,
      bookingId: created.insertId, note: `Reserved for booking ${ref}`,
    });
    return {
      bookingId: created.insertId, total, credit: payment.credit,
      discount: discount && { name: discount.name, percent: discount.percent },
    };
  });
}

async function lockForDecision(connection, bookingId, actor) {
  const [[row]] = await connection.execute(
    "SELECT booking_id, user_id, provider_id, status, payment_status, total_price, start_date, (expires_at IS NOT NULL AND expires_at <= NOW()) AS hold_expired FROM bookings WHERE booking_id = ? FOR UPDATE",
    [bookingId]
  );
  if (!row) return { problem: "not-found" };
  if (!actor.isAdmin && row.provider_id !== actor.userId) return { problem: "not-found" };
  return { row };
}

export async function confirm(bookingId, actor, note) {
  return inTransaction(async (connection) => {
    const locked = await lockForDecision(connection, bookingId, actor);
    if (locked.problem) return locked;
    const { row } = locked;
    if (row.status !== "pending") return { problem: "not-pending", status: row.status };
    if (row.hold_expired) return { problem: "expired" };

    await connection.execute(
      `UPDATE bookings SET status = 'confirmed', payment_status = IF(payment_status = 'held', 'captured', payment_status),
         decided_by = ?, decided_at = NOW(), decision_note = ? WHERE booking_id = ?`,
      [actor.userId, note || null, bookingId]
    );
    if (row.provider_id && row.payment_status === "held") {
      await Wallet.move(connection, row.provider_id, "earning_pending", { pending: providerShare(row.total_price) },
        { bookingId, note: "Earning from a confirmed booking", onceKey: `earning_pending:${bookingId}` });
    }
    const invoice = await Invoice.issue(connection, "stay", bookingId);
    return { invoice };
  });
}

export async function reject(bookingId, actor, note) {
  return inTransaction(async (connection) => {
    const locked = await lockForDecision(connection, bookingId, actor);
    if (locked.problem) return locked;
    const { row } = locked;
    if (row.status !== "pending") return { problem: "not-pending", status: row.status };
    await connection.execute(
      `UPDATE bookings SET status = 'rejected', payment_status = IF(payment_status = 'held', 'released', payment_status),
         decided_by = ?, decided_at = NOW(), decision_note = ? WHERE booking_id = ?`,
      [actor.userId, note || null, bookingId]
    );
    const refunded = await Credit.refund(connection, row.user_id, { bookingId }, actor.isAdmin ? actor.userId : null,
      "Reserved funds released: booking not confirmed");
    return { refunded, paymentStatus: Number(refunded) > 0 ? "released" : "unpaid" };
  });
}

export async function cancel(bookingId, by, actorId, note, todayIso) {
  return inTransaction(async (connection) => {
    const [[row]] = await connection.execute(
      `SELECT booking_id, user_id, provider_id, status, payment_status, total_price,
              DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date
       FROM bookings WHERE booking_id = ? FOR UPDATE`,
      [bookingId]
    );
    if (!row || (by === "customer" && row.user_id !== actorId)) return { problem: "not-found" };
    if (!["pending", "confirmed"].includes(row.status)) return { problem: "already-closed", status: row.status };
    if (by === "customer" && row.start_date <= todayIso) return { problem: "started" };

    const wasConfirmed = row.status === "confirmed";
    const newStatus = wasConfirmed ? "refunded" : "cancelled";
    const hadPayment = ["held", "captured"].includes(row.payment_status);
    const newPayment = !hadPayment ? row.payment_status : wasConfirmed ? "refunded" : "released";
    await connection.execute(
      `UPDATE bookings SET status = ?, payment_status = ?, decided_by = ?, decided_at = NOW(),
         decision_note = COALESCE(?, decision_note) WHERE booking_id = ?`,
      [newStatus, newPayment, actorId, note || null, bookingId]
    );
    const refunded = await Credit.refund(connection, row.user_id, { bookingId }, by === "admin" ? actorId : null,
      wasConfirmed ? "Refund: confirmed booking cancelled" : "Reserved funds released: booking cancelled");
    const share = wasConfirmed && row.provider_id && row.payment_status === "captured" ? await pendingEarning(connection, bookingId) : null;
    if (share) {
      const moved = await Wallet.move(connection, row.provider_id, "earning_reversed", { pending: "-" + share },
        { bookingId, adminId: by === "admin" ? actorId : null, note: "Booking refunded to the customer", onceKey: `earning_reversed:${bookingId}` });
      if (!moved) throw new Error("The provider's pending balance does not cover the reversal");
    }
    if (wasConfirmed) await Invoice.markPayment(connection, "stay", bookingId, "Refunded");
    return { refunded, paymentStatus: newPayment, status: newStatus };
  });
}

export async function expireStale() {
  const [rows] = await db.execute("SELECT booking_id FROM bookings WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at <= NOW() LIMIT 100");
  const expired = [];
  for (const { booking_id: id } of rows) {
    const result = await inTransaction(async (connection) => {
      const [[row]] = await connection.execute("SELECT user_id, status, expires_at FROM bookings WHERE booking_id = ? FOR UPDATE", [id]);
      if (!row || row.status !== "pending" || new Date(row.expires_at) > new Date()) return { problem: "changed" };
      await connection.execute(
        `UPDATE bookings SET status = 'cancelled', payment_status = IF(payment_status = 'held', 'released', payment_status),
           decided_at = NOW(), decision_note = 'Expired: not confirmed in time' WHERE booking_id = ?`, [id]);
      await Credit.refund(connection, row.user_id, { bookingId: id }, null, "Reserved funds released: request expired");
      return { ok: true };
    });
    if (result.ok) expired.push(id);
  }
  return expired;
}

export async function completeFinished() {
  const [rows] = await db.execute("SELECT booking_id FROM bookings WHERE status = 'confirmed' AND end_date <= CURDATE() LIMIT 100");
  const completed = [];
  for (const { booking_id: id } of rows) {
    const result = await inTransaction(async (connection) => {
      const [[row]] = await connection.execute("SELECT provider_id, status, payment_status, total_price FROM bookings WHERE booking_id = ? FOR UPDATE", [id]);
      if (!row || row.status !== "confirmed") return { problem: "changed" };
      await connection.execute("UPDATE bookings SET status = 'completed', completed_at = NOW() WHERE booking_id = ?", [id]);
      const share = row.provider_id && row.payment_status === "captured" ? await pendingEarning(connection, id) : null;
      if (share) {
        await Wallet.move(connection, row.provider_id, "earning_released", { pending: "-" + share, available: share },
          { bookingId: id, note: "Stay completed: earning available", onceKey: `earning_released:${id}` });
      }
      return { ok: true };
    });
    if (result.ok) completed.push(id);
  }
  return completed;
}

export async function findDueReminders(hours) {
  const [rows] = await db.execute(
    `SELECT b.booking_id FROM bookings b WHERE b.status = 'confirmed' AND b.reminder_sent_at IS NULL
       AND b.start_date >= CURDATE() AND b.start_date <= DATE(NOW() + INTERVAL ? HOUR) LIMIT 100`, [hours]);
  return rows.map((row) => row.booking_id);
}
export async function markReminder(bookingId) {
  const [result] = await db.execute("UPDATE bookings SET reminder_sent_at = NOW() WHERE booking_id = ? AND reminder_sent_at IS NULL", [bookingId]);
  return result.affectedRows > 0;
}
export async function findDueFeedback() {
  const [rows] = await db.execute("SELECT booking_id FROM bookings WHERE status = 'completed' AND feedback_sent_at IS NULL LIMIT 100");
  return rows.map((row) => row.booking_id);
}
export async function markFeedback(bookingId) {
  const [result] = await db.execute("UPDATE bookings SET feedback_sent_at = NOW() WHERE booking_id = ? AND feedback_sent_at IS NULL", [bookingId]);
  return result.affectedRows > 0;
}

export async function findById(bookingId) {
  const [rows] = await db.execute(`SELECT ${BOOKING_COLUMNS} ${BOOKING_JOINS} WHERE b.booking_id = ?`, [bookingId]);
  return rows[0];
}

export async function findByReference(ref) {
  const [rows] = await db.execute(`SELECT ${BOOKING_COLUMNS} ${BOOKING_JOINS} WHERE b.reference = ?`, [ref]);
  return rows[0];
}

export async function findByUser(userId) {
  const [rows] = await db.execute(
    `SELECT ${BOOKING_COLUMNS} ${BOOKING_JOINS} WHERE b.user_id = ? ORDER BY b.created_at DESC, b.booking_id DESC LIMIT 50`,
    [userId]
  );
  return rows;
}

export async function findAll(filters) {
  const conditions = [];
  const values = [];
  if (filters.status) { conditions.push("b.status = ?"); values.push(filters.status); }
  if (filters.type) { conditions.push("a.type = ?"); values.push(filters.type); }
  if (filters.providerId) { conditions.push("b.provider_id = ?"); values.push(filters.providerId); }
  if (filters.userId) { conditions.push("b.user_id = ?"); values.push(filters.userId); }
  if (filters.search) {
    const pattern = "%" + escapeLike(filters.search) + "%";
    conditions.push("(CONCAT(u.first_name, ' ', u.last_name) LIKE ? OR u.email LIKE ? OR a.name LIKE ? OR b.reference LIKE ?)");
    values.push(pattern, pattern, pattern, pattern);
  }
  const where = conditions.length > 0 ? "WHERE " + conditions.join(" AND ") : "";
  const offset = (filters.page - 1) * filters.limit;
  const [countRows] = await db.execute(`SELECT COUNT(*) AS total ${BOOKING_JOINS} ${where}`, values);
  const [rows] = await db.execute(
    `SELECT ${BOOKING_COLUMNS} ${BOOKING_JOINS} ${where}
     ORDER BY b.status = 'pending' DESC, b.created_at DESC, b.booking_id DESC
     LIMIT ? OFFSET ?`,
    [...values, filters.limit, offset]
  );
  return { rows, total: countRows[0].total };
}

export async function findBookedDates(accId) {
  const [rows] = await db.execute(
    `SELECT DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
     FROM bookings WHERE acc_id = ? AND status IN ${ACTIVE} AND end_date > CURDATE() ORDER BY start_date`,
    [accId]
  );
  return rows;
}

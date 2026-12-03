import db, { escapeLike } from "../utils/database.js";
import * as Credit from "./credit.js";
import * as Invoice from "./invoice.js";
import { reference } from "../utils/secrets.js";
import { holdExpiry } from "../utils/hold-expiry.js";

const TICKET_COLUMNS = `
  k.ticket_id, k.reference, k.user_id, k.type, k.origin, k.destination, k.trip_type, k.travelers,
  k.seat_class, k.subtotal_price, k.total_price, k.discount_percent, k.status, k.payment_status,
  k.decision_note, k.decided_at, k.created_at,
  DATE_FORMAT(k.depart_date, '%Y-%m-%d') AS depart_date,
  DATE_FORMAT(k.return_date, '%Y-%m-%d') AS return_date,
  u.first_name, u.last_name, u.email,
  i.invoice_id, i.invoice_number,
  (SELECT -t.amount FROM credit_transactions t
   WHERE t.ticket_id = k.ticket_id AND t.type = 'ticket' LIMIT 1) AS paid_with_credit`;

const TICKET_JOINS = `
  FROM tickets k
  JOIN users u ON u.user_id = k.user_id
  LEFT JOIN invoices i ON i.ticket_id = k.ticket_id`;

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

export async function createWithCredit(ticket) {
  return inTransaction(async (connection) => {
    await connection.execute("SELECT user_id FROM users WHERE user_id = ? FOR UPDATE", [ticket.userId]);
    const [same] = await connection.execute(
      `SELECT COUNT(*) AS n FROM tickets WHERE user_id = ? AND type = ? AND origin = ? AND destination = ?
         AND depart_date = ? AND status IN ('pending','confirmed') AND created_at > NOW() - INTERVAL 10 MINUTE`,
      [ticket.userId, ticket.type, ticket.origin, ticket.destination, ticket.departDate]
    );
    if (same[0].n > 0) return { problem: "duplicate" };

    const payment = await Credit.pay(connection, ticket.userId, ticket.total);
    if (!payment.paid) return { problem: "no-credit", credit: payment.credit };

    const ref = reference("ETT");
    const [created] = await connection.execute(
      `INSERT INTO tickets
         (reference, user_id, type, origin, destination, trip_type, depart_date, return_date, travelers,
          seat_class, subtotal_price, total_price, discount_percent, payment_status, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'held', ?)`,
      [ref, ticket.userId, ticket.type, ticket.origin, ticket.destination, ticket.tripType,
       ticket.departDate, ticket.returnDate, ticket.travelers, ticket.seatClass, ticket.subtotal || ticket.total,
       ticket.total, ticket.discountPercent ?? null,
       holdExpiry(ticket.departDate)]
    );
    await Credit.addRow(connection, {
      userId: ticket.userId, type: "ticket", amount: "-" + ticket.total, balanceAfter: payment.credit,
      ticketId: created.insertId, note: `Reserved for ticket ${ref}`,
    });
    return { ticketId: created.insertId, credit: payment.credit };
  });
}

async function lock(connection, ticketId) {
  const [[row]] = await connection.execute(
    `SELECT ticket_id, user_id, status, payment_status, DATE_FORMAT(depart_date, '%Y-%m-%d') AS depart_date,
       (expires_at IS NOT NULL AND expires_at <= NOW()) AS hold_expired
     FROM tickets WHERE ticket_id = ? FOR UPDATE`, [ticketId]);
  return row;
}

export async function confirm(ticketId, adminId, note) {
  return inTransaction(async (connection) => {
    const row = await lock(connection, ticketId);
    if (!row) return { problem: "not-found" };
    if (row.status !== "pending") return { problem: "not-pending", status: row.status };
    if (row.hold_expired) return { problem: "expired" };
    await connection.execute(
      `UPDATE tickets SET status = 'confirmed', payment_status = IF(payment_status = 'held', 'captured', payment_status),
         decided_by = ?, decided_at = NOW(), decision_note = ? WHERE ticket_id = ?`,
      [adminId, note || null, ticketId]
    );
    const invoice = await Invoice.issue(connection, "ticket", ticketId);
    return { invoice };
  });
}

export async function reject(ticketId, adminId, note) {
  return inTransaction(async (connection) => {
    const row = await lock(connection, ticketId);
    if (!row) return { problem: "not-found" };
    if (row.status !== "pending") return { problem: "not-pending", status: row.status };
    await connection.execute(
      `UPDATE tickets SET status = 'rejected', payment_status = IF(payment_status = 'held', 'released', payment_status),
         decided_by = ?, decided_at = NOW(), decision_note = ? WHERE ticket_id = ?`,
      [adminId, note || null, ticketId]
    );
    const refunded = await Credit.refund(connection, row.user_id, { ticketId }, adminId, "Reserved funds released: ticket not confirmed");
    return { refunded, paymentStatus: Number(refunded) > 0 ? "released" : "unpaid" };
  });
}

export async function cancel(ticketId, by, actorId, note, todayIso) {
  return inTransaction(async (connection) => {
    const row = await lock(connection, ticketId);
    if (!row || (by === "customer" && row.user_id !== actorId)) return { problem: "not-found" };
    if (!["pending", "confirmed"].includes(row.status)) return { problem: "already-closed", status: row.status };
    if (by === "customer" && row.depart_date <= todayIso) return { problem: "started" };
    const wasConfirmed = row.status === "confirmed";
    const hadPayment = ["held", "captured"].includes(row.payment_status);
    const newPayment = !hadPayment ? row.payment_status : wasConfirmed ? "refunded" : "released";
    const newStatus = wasConfirmed ? "refunded" : "cancelled";
    await connection.execute(
      `UPDATE tickets SET status = ?, payment_status = ?, decided_by = ?, decided_at = NOW(),
         decision_note = COALESCE(?, decision_note) WHERE ticket_id = ?`,
      [newStatus, newPayment, actorId, note || null, ticketId]
    );
    const refunded = await Credit.refund(connection, row.user_id, { ticketId }, by === "admin" ? actorId : null,
      wasConfirmed ? "Refund: confirmed ticket cancelled" : "Reserved funds released: ticket cancelled");
    if (wasConfirmed) await Invoice.markPayment(connection, "ticket", ticketId, "Refunded");
    return { refunded, paymentStatus: newPayment, status: newStatus };
  });
}

export async function expireStale() {
  const [rows] = await db.execute(
    "SELECT ticket_id FROM tickets WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at <= NOW() LIMIT 100"
  );
  const expired = [];
  for (const { ticket_id: id } of rows) {
    const result = await inTransaction(async (connection) => {
      const row = await lock(connection, id);
      if (!row || row.status !== "pending") return { problem: "changed" };
      await connection.execute(
        `UPDATE tickets SET status = 'cancelled', payment_status = IF(payment_status = 'held', 'released', payment_status),
           decided_at = NOW(), decision_note = 'Expired: not confirmed in time' WHERE ticket_id = ?`, [id]);
      await Credit.refund(connection, row.user_id, { ticketId: id }, null, "Reserved funds released: request expired");
      return { ok: true };
    });
    if (result.ok) expired.push(id);
  }
  return expired;
}

export async function completeFinished() {
  const [result] = await db.execute(
    `UPDATE tickets SET status = 'completed', completed_at = NOW()
     WHERE status = 'confirmed' AND COALESCE(return_date, depart_date) < CURDATE()`);
  return result.affectedRows;
}

export async function findDueReminders(hours) {
  const [rows] = await db.execute(
    `SELECT ticket_id FROM tickets WHERE status = 'confirmed' AND reminder_sent_at IS NULL
       AND depart_date >= CURDATE() AND depart_date <= DATE(NOW() + INTERVAL ? HOUR) LIMIT 100`, [hours]);
  return rows.map((row) => row.ticket_id);
}
export async function markReminder(ticketId) {
  const [result] = await db.execute("UPDATE tickets SET reminder_sent_at = NOW() WHERE ticket_id = ? AND reminder_sent_at IS NULL", [ticketId]);
  return result.affectedRows > 0;
}
export async function findDueFeedback() {
  const [rows] = await db.execute("SELECT ticket_id FROM tickets WHERE status = 'completed' AND feedback_sent_at IS NULL LIMIT 100");
  return rows.map((row) => row.ticket_id);
}
export async function markFeedback(ticketId) {
  const [result] = await db.execute("UPDATE tickets SET feedback_sent_at = NOW() WHERE ticket_id = ? AND feedback_sent_at IS NULL", [ticketId]);
  return result.affectedRows > 0;
}

export async function findById(ticketId) {
  const [rows] = await db.execute(`SELECT ${TICKET_COLUMNS} ${TICKET_JOINS} WHERE k.ticket_id = ?`, [ticketId]);
  return rows[0];
}

export async function findByUser(userId) {
  const [rows] = await db.execute(
    `SELECT ${TICKET_COLUMNS} ${TICKET_JOINS} WHERE k.user_id = ? ORDER BY k.created_at DESC, k.ticket_id DESC LIMIT 50`,
    [userId]
  );
  return rows;
}

export async function findAll(filters) {
  const conditions = [];
  const values = [];
  if (filters.status) { conditions.push("k.status = ?"); values.push(filters.status); }
  if (filters.type) { conditions.push("k.type = ?"); values.push(filters.type); }
  if (filters.search) {
    const pattern = "%" + escapeLike(filters.search) + "%";
    conditions.push("(CONCAT(u.first_name, ' ', u.last_name) LIKE ? OR u.email LIKE ? OR k.origin LIKE ? OR k.destination LIKE ? OR k.reference LIKE ?)");
    values.push(pattern, pattern, pattern, pattern, pattern);
  }
  const where = conditions.length > 0 ? "WHERE " + conditions.join(" AND ") : "";
  const offset = (filters.page - 1) * filters.limit;
  const [countRows] = await db.execute(`SELECT COUNT(*) AS total ${TICKET_JOINS} ${where}`, values);
  const [rows] = await db.execute(
    `SELECT ${TICKET_COLUMNS} ${TICKET_JOINS} ${where}
     ORDER BY k.status = 'pending' DESC, k.created_at DESC, k.ticket_id DESC LIMIT ? OFFSET ?`,
    [...values, filters.limit, offset]
  );
  return { rows, total: countRows[0].total };
}

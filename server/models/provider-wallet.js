import db from "../utils/database.js";
import { reference } from "../utils/secrets.js";

const D = "CAST(? AS DECIMAL(12,2))";

export function toCents(value) {
  return Math.round(Number(value) * 100);
}
export function fromCents(cents) {
  return (cents / 100).toFixed(2);
}

export async function ensureWallet(connection, providerId) {
  await connection.execute("INSERT IGNORE INTO provider_wallets (provider_id) VALUES (?)", [providerId]);
}

export async function move(connection, providerId, type, change, link = {}) {
  await ensureWallet(connection, providerId);
  const [[wallet]] = await connection.execute(
    "SELECT pending_balance, available_balance, reserved_balance FROM provider_wallets WHERE provider_id = ? FOR UPDATE",
    [providerId]
  );
  if (link.onceKey) {
    const [[done]] = await connection.execute("SELECT COUNT(*) AS n FROM provider_transactions WHERE once_key = ?", [link.onceKey]);
    if (done.n > 0) return { alreadyDone: true, ...wallet };
  }
  const pending = toCents(change.pending || 0);
  const available = toCents(change.available || 0);
  const reserved = toCents(change.reserved || 0);
  const after = {
    pending: toCents(wallet.pending_balance) + pending,
    available: toCents(wallet.available_balance) + available,
    reserved: toCents(wallet.reserved_balance) + reserved,
  };
  if (after.pending < 0 || after.available < 0 || after.reserved < 0) return null;

  const earned = type === "earning_pending" ? pending : type === "earning_reversed" ? pending : 0;
  const withdrawn = type === "withdrawal_paid" ? -reserved : 0;
  await connection.execute(
    `UPDATE provider_wallets
     SET pending_balance = pending_balance + ${D}, available_balance = available_balance + ${D},
         reserved_balance = reserved_balance + ${D}, total_earned = total_earned + ${D},
         total_withdrawn = total_withdrawn + ${D}
     WHERE provider_id = ?`,
    [fromCents(pending), fromCents(available), fromCents(reserved), fromCents(earned), fromCents(withdrawn), providerId]
  );
  await connection.execute(
    `INSERT INTO provider_transactions
       (reference, provider_id, type, pending_change, available_change, reserved_change,
        pending_after, available_after, reserved_after, booking_id, withdrawal_id, admin_id, note, once_key)
     VALUES (?, ?, ?, ${D}, ${D}, ${D}, ${D}, ${D}, ${D}, ?, ?, ?, ?, ?)`,
    [reference("ETP"), providerId, type, fromCents(pending), fromCents(available), fromCents(reserved),
     fromCents(after.pending), fromCents(after.available), fromCents(after.reserved),
     link.bookingId || null, link.withdrawalId || null, link.adminId || null, link.note || null, link.onceKey || null]
  );
  return {
    pending_balance: fromCents(after.pending),
    available_balance: fromCents(after.available),
    reserved_balance: fromCents(after.reserved),
  };
}

export async function getWallet(providerId) {
  const [[row]] = await db.execute(
    `SELECT provider_id, currency, pending_balance, available_balance, reserved_balance, total_earned, total_withdrawn, updated_at
     FROM provider_wallets WHERE provider_id = ?`,
    [providerId]
  );
  return row || {
    provider_id: providerId, currency: "USD", pending_balance: "0.00", available_balance: "0.00",
    reserved_balance: "0.00", total_earned: "0.00", total_withdrawn: "0.00", updated_at: null,
  };
}

export async function findTransactions(providerId, limit = 50) {
  const [rows] = await db.execute(
    `SELECT t.transaction_id, t.reference, t.type, t.pending_change, t.available_change, t.reserved_change,
            t.pending_after, t.available_after, t.reserved_after, t.booking_id, t.withdrawal_id, t.note, t.created_at,
            b.reference AS booking_reference, w.reference AS withdrawal_reference
     FROM provider_transactions t
     LEFT JOIN bookings b ON b.booking_id = t.booking_id
     LEFT JOIN withdrawal_requests w ON w.withdrawal_id = t.withdrawal_id
     WHERE t.provider_id = ?
     ORDER BY t.transaction_id DESC LIMIT ?`,
    [providerId, limit]
  );
  return rows;
}

export const WITHDRAWAL_STATUSES = ["pending", "under_review", "approved", "processing", "completed", "rejected", "cancelled"];
const OPEN = ["pending", "under_review", "approved", "processing"];
export const NEXT_STATUSES = {
  pending: ["under_review", "approved", "rejected"],
  under_review: ["approved", "rejected"],
  approved: ["processing", "completed", "rejected"],
  processing: ["completed", "rejected"],
  completed: [],
  rejected: [],
  cancelled: [],
};

const WITHDRAWAL_COLUMNS = `
  w.withdrawal_id, w.reference, w.provider_id, w.amount, w.currency, w.status, w.payout_method, w.payout_details,
  w.provider_note, w.admin_note, w.external_reference, w.reviewed_at, w.completed_at, w.created_at, w.updated_at,
  u.first_name, u.last_name, u.email, p.business_name, p.phone_e164,
  r.email AS reviewed_by_email, c.email AS completed_by_email`;
const WITHDRAWAL_JOINS = `
  FROM withdrawal_requests w
  JOIN users u ON u.user_id = w.provider_id
  LEFT JOIN provider_profiles p ON p.user_id = w.provider_id
  LEFT JOIN users r ON r.user_id = w.reviewed_by
  LEFT JOIN users c ON c.user_id = w.completed_by`;

export async function findWithdrawal(withdrawalId) {
  const [[row]] = await db.execute(`SELECT ${WITHDRAWAL_COLUMNS} ${WITHDRAWAL_JOINS} WHERE w.withdrawal_id = ?`, [withdrawalId]);
  return row;
}

export async function findWithdrawals(filters) {
  const conditions = [];
  const values = [];
  if (filters.providerId) { conditions.push("w.provider_id = ?"); values.push(filters.providerId); }
  if (filters.status) { conditions.push("w.status = ?"); values.push(filters.status); }
  if (filters.search) {
    const pattern = "%" + filters.search.replace(/[%_\\]/g, "\\$&") + "%";
    conditions.push("(w.reference LIKE ? OR u.email LIKE ? OR p.business_name LIKE ? OR CONCAT(u.first_name, ' ', u.last_name) LIKE ?)");
    values.push(pattern, pattern, pattern, pattern);
  }
  const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
  const limit = filters.limit || 20;
  const offset = ((filters.page || 1) - 1) * limit;
  const [[{ total }]] = await db.execute(`SELECT COUNT(*) AS total ${WITHDRAWAL_JOINS} ${where}`, values);
  const [rows] = await db.execute(
    `SELECT ${WITHDRAWAL_COLUMNS} ${WITHDRAWAL_JOINS} ${where}
     ORDER BY FIELD(w.status, 'pending', 'under_review', 'approved', 'processing') = 0, w.created_at DESC
     LIMIT ? OFFSET ?`,
    [...values, limit, offset]
  );
  return { rows, total };
}

export async function requestWithdrawal(providerId, data) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    await ensureWallet(connection, providerId);
    const [[wallet]] = await connection.execute(
      "SELECT available_balance FROM provider_wallets WHERE provider_id = ? FOR UPDATE", [providerId]);
    if (toCents(wallet.available_balance) < toCents(data.amount)) {
      await connection.rollback();
      return { problem: "insufficient", available: wallet.available_balance };
    }
    const ref = reference("ETW");
    const [created] = await connection.execute(
      `INSERT INTO withdrawal_requests (reference, provider_id, amount, payout_method, payout_details, provider_note)
       VALUES (?, ?, CAST(? AS DECIMAL(12,2)), ?, ?, ?)`,
      [ref, providerId, data.amount, data.payoutMethod, data.payoutDetails, data.note || null]
    );
    const moved = await move(connection, providerId, "withdrawal_reserved",
      { available: "-" + data.amount, reserved: data.amount },
      { withdrawalId: created.insertId, note: "Reserved for withdrawal " + ref, onceKey: `withdrawal_reserved:${created.insertId}` });
    if (!moved) {
      await connection.rollback();
      return { problem: "insufficient", available: wallet.available_balance };
    }
    await connection.commit();
    return { withdrawalId: created.insertId, reference: ref };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function changeWithdrawal(withdrawalId, newStatus, actor, extra = {}) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [[row]] = await connection.execute(
      "SELECT withdrawal_id, reference, provider_id, amount, status FROM withdrawal_requests WHERE withdrawal_id = ? FOR UPDATE",
      [withdrawalId]
    );
    if (!row) { await connection.rollback(); return { problem: "not-found" }; }
    if (!actor.isAdmin) {
      if (row.provider_id !== actor.userId) { await connection.rollback(); return { problem: "not-found" }; }
      if (newStatus !== "cancelled" || !["pending", "under_review"].includes(row.status)) {
        await connection.rollback();
        return { problem: "not-allowed", status: row.status };
      }
    } else if (!(NEXT_STATUSES[row.status] || []).includes(newStatus)) {
      await connection.rollback();
      return { problem: "not-allowed", status: row.status };
    }

    if (newStatus === "completed") {
      const moved = await move(connection, row.provider_id, "withdrawal_paid", { reserved: "-" + row.amount },
        { withdrawalId, adminId: actor.userId, note: "Paid out: " + extra.externalReference, onceKey: `withdrawal_paid:${withdrawalId}` });
      if (!moved) throw new Error("The reserved balance does not cover this withdrawal");
      await connection.execute(
        `UPDATE withdrawal_requests SET status = 'completed', external_reference = ?, admin_note = COALESCE(?, admin_note),
           completed_by = ?, completed_at = NOW() WHERE withdrawal_id = ?`,
        [extra.externalReference, extra.note || null, actor.userId, withdrawalId]
      );
    } else if (newStatus === "rejected" || newStatus === "cancelled") {
      const moved = await move(connection, row.provider_id, "withdrawal_released", { reserved: "-" + row.amount, available: row.amount },
        { withdrawalId, adminId: actor.isAdmin ? actor.userId : null, note: `Withdrawal ${newStatus}`, onceKey: `withdrawal_released:${withdrawalId}` });
      if (!moved) throw new Error("The reserved balance does not cover this withdrawal");
      await connection.execute(
        `UPDATE withdrawal_requests SET status = ?, admin_note = COALESCE(?, admin_note),
           reviewed_by = COALESCE(?, reviewed_by), reviewed_at = IF(? IS NULL, reviewed_at, NOW()) WHERE withdrawal_id = ?`,
        [newStatus, extra.note || null, actor.isAdmin ? actor.userId : null, actor.isAdmin ? actor.userId : null, withdrawalId]
      );
    } else {
      await connection.execute(
        "UPDATE withdrawal_requests SET status = ?, admin_note = COALESCE(?, admin_note), reviewed_by = ?, reviewed_at = NOW() WHERE withdrawal_id = ?",
        [newStatus, extra.note || null, actor.userId, withdrawalId]
      );
    }
    await connection.commit();
    return { withdrawal: await findWithdrawal(withdrawalId), previous: row.status };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function countOpenWithdrawals() {
  const [[row]] = await db.execute(`SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount FROM withdrawal_requests WHERE status IN (${OPEN.map(() => "?").join(",")})`, OPEN);
  return row;
}

export async function earningsSummary(providerId) {
  const [[row]] = await db.execute(
    `SELECT
       COUNT(*) AS bookings,
       COALESCE(SUM(CASE WHEN status IN ('confirmed','completed') THEN total_price END), 0) AS confirmed_revenue,
       SUM(status = 'pending') AS awaiting,
       SUM(status = 'confirmed') AS upcoming,
       SUM(status = 'completed') AS completed
     FROM bookings WHERE provider_id = ?`,
    [providerId]
  );
  return row;
}

import db, { escapeLike } from "../utils/database.js";
import { reference } from "../utils/secrets.js";

const MONEY = "CAST(? AS DECIMAL(10,2))";

export async function pay(connection, userId, amount) {
  const [result] = await connection.execute(
    `UPDATE users SET credit = credit - ${MONEY} WHERE user_id = ? AND credit >= ${MONEY}`,
    [amount, userId, amount]
  );
  const [rows] = await connection.execute("SELECT credit FROM users WHERE user_id = ?", [userId]);
  return { paid: result.affectedRows > 0, credit: rows[0].credit };
}

export async function addRow(connection, row) {
  const ref = row.reference || reference(row.type === "top_up" ? "ETD" : "ETX");
  await connection.execute(
    `INSERT INTO credit_transactions
       (reference, user_id, type, amount, balance_after, booking_id, ticket_id, admin_id, note,
        idempotency_key, external_reference)
     VALUES (?, ?, ?, ${MONEY}, ?, ?, ?, ?, ?, ?, ?)`,
    [ref, row.userId, row.type, row.amount, row.balanceAfter, row.bookingId || null, row.ticketId || null,
     row.adminId || null, row.note || null, row.idempotencyKey || null, row.externalReference || null]
  );
  return ref;
}

export async function refund(connection, userId, bought, adminId, note) {
  const column = bought.ticketId ? "ticket_id" : "booking_id";
  const type = bought.ticketId ? "ticket" : "booking";
  const id = bought.ticketId || bought.bookingId;

  const [payments] = await connection.execute(
    `SELECT -amount AS paid FROM credit_transactions WHERE ${column} = ? AND type = ?`, [id, type]);
  if (payments.length === 0) return "0.00";
  const [refunds] = await connection.execute(
    `SELECT COUNT(*) AS n FROM credit_transactions WHERE ${column} = ? AND type = 'refund'`, [id]);
  if (refunds[0].n > 0) return "0.00";

  const paid = payments[0].paid;
  await connection.execute(`UPDATE users SET credit = credit + ${MONEY} WHERE user_id = ?`, [paid, userId]);
  const [rows] = await connection.execute("SELECT credit FROM users WHERE user_id = ?", [userId]);
  await addRow(connection, {
    userId, type: "refund", amount: paid, balanceAfter: rows[0].credit,
    bookingId: bought.bookingId, ticketId: bought.ticketId, adminId, note,
  });
  return paid;
}

export async function findByUser(userId, limit) {
  const [rows] = await db.execute(
    `SELECT t.transaction_id, t.reference, t.type, t.amount, t.currency, t.balance_after, t.booking_id,
            t.ticket_id, t.note, t.external_reference, t.created_at, a.name AS stay_name,
            b.reference AS booking_reference, k.reference AS ticket_reference,
            k.type AS ticket_type, k.origin AS ticket_origin, k.destination AS ticket_destination
     FROM credit_transactions t
     LEFT JOIN bookings b ON b.booking_id = t.booking_id
     LEFT JOIN accommodations a ON a.acc_id = b.acc_id
     LEFT JOIN tickets k ON k.ticket_id = t.ticket_id
     WHERE t.user_id = ?
     ORDER BY t.created_at DESC, t.transaction_id DESC
     LIMIT ?`,
    [userId, limit]
  );
  return rows;
}

export async function reservedTotal(userId) {
  const [[row]] = await db.execute(
    `SELECT COALESCE((SELECT SUM(total_price) FROM bookings WHERE user_id = ? AND payment_status = 'held'), 0)
          + COALESCE((SELECT SUM(total_price) FROM tickets WHERE user_id = ? AND payment_status = 'held'), 0) AS reserved`,
    [userId, userId]
  );
  return row.reserved;
}

export async function findAll(filters) {
  const conditions = [];
  const values = [];
  if (filters.type) { conditions.push("t.type = ?"); values.push(filters.type); }
  if (filters.userId) { conditions.push("t.user_id = ?"); values.push(filters.userId); }
  if (filters.from) { conditions.push("t.created_at >= ?"); values.push(filters.from); }
  if (filters.to) { conditions.push("t.created_at < DATE_ADD(?, INTERVAL 1 DAY)"); values.push(filters.to); }
  if (filters.search) {
    const pattern = "%" + escapeLike(filters.search) + "%";
    conditions.push("(t.reference LIKE ? OR t.external_reference LIKE ? OR u.email LIKE ? OR CONCAT(u.first_name, ' ', u.last_name) LIKE ?)");
    values.push(pattern, pattern, pattern, pattern);
  }
  const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
  const offset = (filters.page - 1) * filters.limit;
  const [[{ total }]] = await db.execute(
    `SELECT COUNT(*) AS total FROM credit_transactions t JOIN users u ON u.user_id = t.user_id ${where}`, values);
  const [rows] = await db.execute(
    `SELECT t.transaction_id, t.reference, t.type, t.amount, t.currency, t.balance_after, t.note,
            t.external_reference, t.created_at, t.booking_id, t.ticket_id,
            u.user_id, u.first_name, u.last_name, u.email, a.email AS admin_email
     FROM credit_transactions t
     JOIN users u ON u.user_id = t.user_id
     LEFT JOIN users a ON a.user_id = t.admin_id
     ${where}
     ORDER BY t.transaction_id DESC
     LIMIT ? OFFSET ?`,
    [...values, filters.limit, offset]
  );
  return { rows, total };
}

export async function totals() {
  const [[row]] = await db.execute(
    `SELECT COALESCE(SUM(CASE WHEN type = 'top_up' THEN amount END), 0) AS deposits,
            COUNT(CASE WHEN type = 'top_up' THEN 1 END) AS deposit_count,
            (SELECT COALESCE(SUM(credit), 0) FROM users) AS wallet_balances
     FROM credit_transactions`
  );
  return row;
}

export async function changeByAdmin(userId, amount, type, adminId, note, maxCredit, extra = {}) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    if (extra.idempotencyKey || extra.externalReference) {
      const [existing] = await connection.execute(
        `SELECT reference, user_id, amount, balance_after, created_at FROM credit_transactions
         WHERE idempotency_key = ? OR (type = ? AND external_reference = ?) LIMIT 1`,
        [extra.idempotencyKey || "", type, extra.externalReference || ""]
      );
      if (existing.length > 0) {
        await connection.rollback();
        return { duplicate: existing[0] };
      }
    }

    const [result] = await connection.execute(
      `UPDATE users SET credit = credit + ${MONEY}
       WHERE user_id = ? AND credit + ${MONEY} >= 0 AND credit + ${MONEY} <= ?`,
      [amount, userId, amount, amount, maxCredit]
    );
    if (result.affectedRows === 0) {
      await connection.rollback();
      return null;
    }
    const [rows] = await connection.execute("SELECT credit FROM users WHERE user_id = ?", [userId]);
    const ref = await addRow(connection, {
      userId, type, amount, balanceAfter: rows[0].credit, adminId, note,
      idempotencyKey: extra.idempotencyKey, externalReference: extra.externalReference,
    });
    await connection.commit();
    return { balance: rows[0].credit, reference: ref, createdAt: new Date() };
  } catch (error) {
    await connection.rollback();
    if (error.code === "ER_DUP_ENTRY") return { duplicate: { reference: null } };
    throw error;
  } finally {
    connection.release();
  }
}

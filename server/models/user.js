import db, { escapeLike } from "../utils/database.js";

export const MAX_FAILED_LOGINS = 8;
export const LOCK_MINUTES = 15;

const PUBLIC_COLUMNS = `u.user_id, u.first_name, u.last_name, u.email, u.role, u.status, u.status_reason,
  u.email_verified_at, u.credit, u.created_at, u.last_login_at,
  d.status AS id_status,
  (d.status = 'verified' AND (d.expiry_date IS NULL OR d.expiry_date >= CURDATE())) AS id_verified,
  p.status AS provider_status`;

const PUBLIC_JOINS = `FROM users u
  LEFT JOIN id_documents d ON d.user_id = u.user_id
  LEFT JOIN provider_profiles p ON p.user_id = u.user_id`;

export async function findById(userId) {
  const [rows] = await db.execute(`SELECT ${PUBLIC_COLUMNS} ${PUBLIC_JOINS} WHERE u.user_id = ?`, [userId]);
  return rows[0];
}

export async function findByEmailWithPassword(email) {
  const [rows] = await db.execute(
    `SELECT user_id, first_name, last_name, email, role, status, credit, created_at, password_hash,
            failed_logins, locked_until, (locked_until IS NOT NULL AND locked_until > NOW()) AS is_locked
     FROM users WHERE email = ?`,
    [email]
  );
  return rows[0];
}

export async function findByEmail(email) {
  const [rows] = await db.execute(`SELECT ${PUBLIC_COLUMNS} ${PUBLIC_JOINS} WHERE u.email = ?`, [email]);
  return rows[0];
}

export async function recordFailedLogin(userId) {
  await db.execute(
    `UPDATE users SET
       locked_until = IF(failed_logins + 1 >= ?, NOW() + INTERVAL ? MINUTE, locked_until),
       failed_logins = IF(failed_logins + 1 >= ?, 0, failed_logins + 1)
     WHERE user_id = ?`,
    [MAX_FAILED_LOGINS, LOCK_MINUTES, MAX_FAILED_LOGINS, userId]
  );
}

export async function recordLogin(userId) {
  await db.execute(
    `UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = NOW(),
       email_verified_at = COALESCE(email_verified_at, NOW())
     WHERE user_id = ?`,
    [userId]
  );
}

export async function markEmailVerified(userId) {
  await db.execute("UPDATE users SET email_verified_at = COALESCE(email_verified_at, NOW()) WHERE user_id = ?", [userId]);
}

export async function findCustomersShort() {
  const [rows] = await db.execute(
    `SELECT user_id, first_name, last_name, email FROM users
     WHERE role IN ('customer', 'provider') ORDER BY first_name, last_name LIMIT 2000`
  );
  return rows;
}

export async function emailExists(email) {
  const [rows] = await db.execute("SELECT user_id FROM users WHERE email = ?", [email]);
  return rows.length > 0;
}

export async function create(firstName, lastName, email, passwordHash, accountType = "customer") {
  const role = accountType === "provider" ? "provider" : "customer";
  const [result] = await db.execute(
    "INSERT INTO users (first_name, last_name, email, password_hash, role, password_changed_at) VALUES (?, ?, ?, ?, ?, NOW())",
    [firstName, lastName, email, passwordHash, role]
  );
  return result.insertId;
}

export async function createFromGoogle(firstName, lastName, email) {
  const [result] = await db.execute(
    "INSERT INTO users (first_name, last_name, email, password_hash, email_verified_at) VALUES (?, ?, ?, NULL, NOW())",
    [firstName, lastName, email]
  );
  return result.insertId;
}

export async function findAllForAdmin(filters) {
  const conditions = [];
  const values = [];
  if (filters.search) {
    const pattern = "%" + escapeLike(filters.search) + "%";
    conditions.push("(CONCAT(u.first_name, ' ', u.last_name) LIKE ? OR u.email LIKE ? OR p.business_name LIKE ?)");
    values.push(pattern, pattern, pattern);
  }
  if (filters.role) { conditions.push("u.role = ?"); values.push(filters.role); }
  if (filters.status) { conditions.push("u.status = ?"); values.push(filters.status); }
  if (filters.idStatus === "none") conditions.push("d.status IS NULL");
  else if (filters.idStatus) { conditions.push("d.status = ?"); values.push(filters.idStatus); }
  const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
  const offset = (filters.page - 1) * filters.limit;

  const [countRows] = await db.execute(`SELECT COUNT(*) AS total ${PUBLIC_JOINS} ${where}`, values);
  const [rows] = await db.execute(
    `SELECT ${PUBLIC_COLUMNS}, p.business_name,
            (SELECT COUNT(*) FROM bookings b WHERE b.user_id = u.user_id) AS booking_count,
            (SELECT COUNT(*) FROM tickets k WHERE k.user_id = u.user_id) AS ticket_count
     ${PUBLIC_JOINS}
     ${where}
     ORDER BY u.created_at DESC, u.user_id DESC
     LIMIT ? OFFSET ?`,
    [...values, filters.limit, offset]
  );
  return { rows, total: countRows[0].total };
}

export async function updatePassword(userId, passwordHash) {
  await db.execute(
    `UPDATE users SET password_hash = ?, password_changed_at = NOW(), failed_logins = 0, locked_until = NULL,
       email_verified_at = COALESCE(email_verified_at, NOW())
     WHERE user_id = ?`,
    [passwordHash, userId]
  );
}

export async function setRole(userId, role) {
  const [result] = await db.execute("UPDATE users SET role = ? WHERE user_id = ?", [role, userId]);
  return result.affectedRows > 0;
}

export async function setStatus(userId, status, reason) {
  const [result] = await db.execute("UPDATE users SET status = ?, status_reason = ? WHERE user_id = ?", [status, reason || null, userId]);
  return result.affectedRows > 0;
}

export async function countActiveAdmins() {
  const [[row]] = await db.execute("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active'");
  return row.n;
}

export async function hasFinancialRecords(userId) {
  const [[row]] = await db.execute(
    `SELECT (SELECT COUNT(*) FROM credit_transactions WHERE user_id = ?)
          + (SELECT COUNT(*) FROM provider_transactions WHERE provider_id = ?)
          + (SELECT COUNT(*) FROM invoices WHERE user_id = ?) AS n`,
    [userId, userId, userId]
  );
  return row.n > 0;
}

export async function deleteById(userId) {
  const [result] = await db.execute("DELETE FROM users WHERE user_id = ?", [userId]);
  return result.affectedRows > 0;
}

export async function endSessions(userId, keepSessionId) {
  await db.execute(
    `DELETE FROM sessions
     WHERE session_id <> ? AND JSON_VALID(data) AND JSON_EXTRACT(data, '$.userId') = ?`,
    [keepSessionId || "", userId]
  );
}

import db from "../utils/database.js";

export async function getDashboardTotals() {
  const [rows] = await db.query(`
    SELECT
      (SELECT COUNT(*) FROM users)                          AS totalUsers,
      (SELECT COUNT(*) FROM users WHERE role = 'customer')  AS customers,
      (SELECT COUNT(*) FROM users WHERE role = 'provider')  AS providers,
      (SELECT COUNT(*) FROM id_documents WHERE status = 'verified') AS verifiedAccounts,
      (SELECT COUNT(*) FROM accommodations)                 AS accommodations,
      (SELECT COUNT(*) FROM accommodations a LEFT JOIN provider_profiles p ON p.user_id = a.provider_id
         WHERE a.status = 'published' AND (a.provider_id IS NULL OR p.status = 'approved')) AS activeListings,
      (SELECT COUNT(*) FROM bookings)                       AS bookings,
      (SELECT COUNT(*) FROM bookings WHERE status = 'pending') + (SELECT COUNT(*) FROM tickets WHERE status = 'pending') AS pendingBookings,
      (SELECT COUNT(*) FROM bookings WHERE status IN ('confirmed','completed')) + (SELECT COUNT(*) FROM tickets WHERE status IN ('confirmed','completed')) AS confirmedBookings,
      (SELECT COUNT(*) FROM tickets)                        AS tickets,
      (SELECT COUNT(*) FROM inquiries WHERE status = 'new') AS newInquiries,
      (SELECT COUNT(*) FROM id_documents WHERE status IN ('pending','processing')) AS pendingVerifications,
      (SELECT COUNT(*) FROM provider_profiles WHERE status = 'pending') AS pendingProviders,
      (SELECT COALESCE(SUM(amount), 0) FROM credit_transactions WHERE type = 'top_up') AS totalDeposits,
      (SELECT COUNT(*) FROM withdrawal_requests WHERE status IN ('pending','under_review','approved','processing')) AS pendingWithdrawals,
      (SELECT COUNT(*) FROM withdrawal_requests WHERE status = 'completed') AS completedWithdrawals,
      (SELECT COALESCE(SUM(amount), 0) FROM withdrawal_requests WHERE status = 'completed') AS completedWithdrawalAmount,
      (SELECT COUNT(*) FROM email_outbox WHERE status = 'failed') AS failedEmails
  `);
  const totals = rows[0];
  for (const key of ["totalDeposits", "completedWithdrawalAmount"]) totals[key] = Number(totals[key]);
  return totals;
}

export async function countStaysByType() {
  const [rows] = await db.query("SELECT type, COUNT(*) AS total FROM accommodations GROUP BY type");
  return rows;
}

export async function countStaysByCountry(limit) {
  const [rows] = await db.query(
    `SELECT d.country, COUNT(*) AS total
     FROM accommodations a
     JOIN destinations d ON d.dest_id = a.dest_id
     GROUP BY d.country
     ORDER BY total DESC, d.country
     LIMIT ?`,
    [limit]
  );
  return rows;
}

export async function countInquiriesByStatus() {
  const [rows] = await db.query("SELECT status, COUNT(*) AS total FROM inquiries GROUP BY status");
  return rows;
}

export async function countBookingsByStatus() {
  const [rows] = await db.query("SELECT status, COUNT(*) AS total FROM bookings GROUP BY status");
  return rows;
}

export async function findLatestUsers(limit) {
  const [rows] = await db.query(
    `SELECT user_id, first_name, last_name, email, role, created_at
     FROM users
     ORDER BY created_at DESC, user_id DESC
     LIMIT ?`,
    [limit]
  );
  return rows;
}

export async function findLatestInquiries(limit) {
  const [rows] = await db.query(
    `SELECT inquiry_id, name, topic, status, created_at
     FROM inquiries
     ORDER BY created_at DESC, inquiry_id DESC
     LIMIT ?`,
    [limit]
  );
  return rows;
}

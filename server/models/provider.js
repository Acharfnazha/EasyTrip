import db, { escapeLike } from "../utils/database.js";

export const CATEGORIES = ["hotel", "chalet", "accommodation", "travel_agency", "tickets", "tourism", "other"];

const COLUMNS = `p.user_id, p.legal_name, p.phone_e164, p.phone_country, p.business_name, p.business_category,
  p.business_location, p.description, p.extra_info, p.status, p.submitted_at, p.reviewed_at, p.review_note,
  p.created_at, p.updated_at`;

export async function findByUser(userId) {
  const [[row]] = await db.execute(`SELECT ${COLUMNS} FROM provider_profiles p WHERE p.user_id = ?`, [userId]);
  return row;
}

export async function save(userId, data, submit) {
  const [result] = await db.execute(
    `INSERT INTO provider_profiles
       (user_id, legal_name, phone_e164, phone_country, business_name, business_category, business_location,
        description, extra_info, status, submitted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) AS new
     ON DUPLICATE KEY UPDATE
       legal_name = new.legal_name, phone_e164 = new.phone_e164, phone_country = new.phone_country,
       business_name = new.business_name, business_category = new.business_category,
       business_location = new.business_location, description = new.description, extra_info = new.extra_info,
       status = IF(provider_profiles.status IN ('approved', 'suspended'), provider_profiles.status, new.status),
       submitted_at = IF(new.status = 'pending', NOW(), provider_profiles.submitted_at)`,
    [userId, data.legalName, data.phone, data.phoneCountry || null, data.businessName, data.category,
     data.location, data.description, data.extraInfo || null, submit ? "pending" : "draft", submit ? new Date() : null]
  );
  return result.affectedRows > 0;
}

export const DECISIONS = {
  approve: { to: "approved", from: ["pending", "info_required", "suspended", "rejected"] },
  reject: { to: "rejected", from: ["pending", "info_required"] },
  request_info: { to: "info_required", from: ["pending"] },
  suspend: { to: "suspended", from: ["approved"] },
};

export async function decide(userId, decision, adminId, note) {
  const rule = DECISIONS[decision];
  const [result] = await db.execute(
    `UPDATE provider_profiles SET status = ?, reviewed_by = ?, reviewed_at = NOW(), review_note = ?
     WHERE user_id = ? AND status IN (${rule.from.map(() => "?").join(",")})`,
    [rule.to, adminId, note || null, userId, ...rule.from]
  );
  return result.affectedRows > 0;
}

export async function findAll(filters) {
  const conditions = [];
  const values = [];
  if (filters.status) { conditions.push("p.status = ?"); values.push(filters.status); }
  if (filters.search) {
    const pattern = "%" + escapeLike(filters.search) + "%";
    conditions.push("(p.business_name LIKE ? OR p.legal_name LIKE ? OR u.email LIKE ? OR p.phone_e164 LIKE ?)");
    values.push(pattern, pattern, pattern, pattern);
  }
  const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
  const offset = (filters.page - 1) * filters.limit;
  const [[{ total }]] = await db.execute(
    `SELECT COUNT(*) AS total FROM provider_profiles p JOIN users u ON u.user_id = p.user_id ${where}`, values);
  const [rows] = await db.execute(
    `SELECT ${COLUMNS}, u.first_name, u.last_name, u.email, u.status AS account_status, u.email_verified_at,
            d.status AS id_status,
            (SELECT COUNT(*) FROM accommodations a WHERE a.provider_id = p.user_id) AS listing_count,
            (SELECT COUNT(*) FROM bookings b WHERE b.provider_id = p.user_id) AS booking_count,
            w.available_balance, w.pending_balance, w.reserved_balance, w.total_earned, w.total_withdrawn
     FROM provider_profiles p
     JOIN users u ON u.user_id = p.user_id
     LEFT JOIN id_documents d ON d.user_id = p.user_id
     LEFT JOIN provider_wallets w ON w.provider_id = p.user_id
     ${where}
     ORDER BY FIELD(p.status, 'pending', 'info_required') = 0, p.submitted_at IS NULL, p.submitted_at, p.user_id
     LIMIT ? OFFSET ?`,
    [...values, filters.limit, offset]
  );
  return { rows, total };
}

export async function countByStatus() {
  const [rows] = await db.execute("SELECT status, COUNT(*) AS total FROM provider_profiles GROUP BY status");
  return Object.fromEntries(rows.map((row) => [row.status, row.total]));
}

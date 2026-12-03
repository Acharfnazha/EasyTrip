import db, { escapeLike } from "../utils/database.js";

const SORT_ORDERS = {
  "recommended": "a.acc_id",
  "price-asc": "a.price ASC, a.acc_id",
  "price-desc": "a.price DESC, a.acc_id",
  "name-asc": "a.name ASC, a.acc_id",
};

export const PUBLIC_CONDITION =
  "a.status = 'published' AND (a.provider_id IS NULL OR (pp.status = 'approved' AND pu.status = 'active' AND pu.role = 'provider'))";

function buildWhere(filters) {
  const conditions = filters.includeHidden ? [] : [PUBLIC_CONDITION];
  const values = [];

  if (filters.type) {
    conditions.push("a.type = ?");
    values.push(filters.type);
  }
  if (filters.season) {
    conditions.push("d.season = ?");
    values.push(filters.season);
  }
  if (filters.start && filters.end) {
    conditions.push(
      `NOT EXISTS (SELECT 1 FROM bookings b
        WHERE b.acc_id = a.acc_id AND b.status IN ('pending','confirmed','completed') AND b.start_date < ? AND b.end_date > ?)`
    );
    values.push(filters.end, filters.start);
  }
  if (filters.setting) {
    conditions.push("a.setting = ?");
    values.push(filters.setting);
  }
  if (filters.minPrice !== null) {
    conditions.push("a.price >= ?");
    values.push(filters.minPrice);
  }
  if (filters.maxPrice !== null) {
    conditions.push("a.price <= ?");
    values.push(filters.maxPrice);
  }
  if (filters.search) {
    const pattern = "%" + escapeLike(filters.search) + "%";
    conditions.push("(a.name LIKE ? OR d.name LIKE ? OR d.country LIKE ? OR a.type LIKE ?)");
    values.push(pattern, pattern, pattern, escapeLike(filters.search) + "%");
  }

  const where = conditions.length > 0 ? "WHERE " + conditions.join(" AND ") : "";
  return { where, values };
}

export async function findAll(filters) {
  const { where, values } = buildWhere(filters);
  const orderBy = SORT_ORDERS[filters.sort] || SORT_ORDERS.recommended;
  const offset = (filters.page - 1) * filters.limit;

  const [countRows] = await db.execute(
    `SELECT COUNT(*) AS total
     FROM accommodations a
     JOIN destinations d ON d.dest_id = a.dest_id
     LEFT JOIN provider_profiles pp ON pp.user_id = a.provider_id
     LEFT JOIN users pu ON pu.user_id = a.provider_id
     ${where}`,
    values
  );

  const [rows] = await db.execute(
    `SELECT a.acc_id, a.name, a.type, a.category, a.setting, a.price, a.description,
            a.image, a.image_alt, d.dest_id, d.name AS dest_name, d.country, d.season,
            a.provider_id, a.status, a.max_guests, a.cancellation_policy, a.check_in_time, a.check_out_time,
            pp.business_name AS provider_name,
            (SELECT ROUND(AVG(r.rating), 1) FROM reviews r WHERE r.acc_id = a.acc_id AND r.status = 'published') AS rating,
            (SELECT COUNT(*) FROM reviews r WHERE r.acc_id = a.acc_id AND r.status = 'published') AS review_count
     FROM accommodations a
     JOIN destinations d ON d.dest_id = a.dest_id
     LEFT JOIN provider_profiles pp ON pp.user_id = a.provider_id
     LEFT JOIN users pu ON pu.user_id = a.provider_id
     ${where}
     ORDER BY ${orderBy}
     LIMIT ? OFFSET ?`,
    [...values, filters.limit, offset]
  );

  return { rows: rows, total: countRows[0].total };
}

export async function findById(accId) {
  const [rows] = await db.execute(
    `SELECT a.acc_id, a.name, a.type, a.category, a.setting, a.price, a.description,
            a.image, a.image_alt, d.dest_id, d.name AS dest_name, d.country, d.season,
            a.provider_id, a.status, a.max_guests, a.cancellation_policy, a.check_in_time, a.check_out_time,
            pp.business_name AS provider_name,
            (SELECT ROUND(AVG(r.rating), 1) FROM reviews r WHERE r.acc_id = a.acc_id AND r.status = 'published') AS rating,
            (SELECT COUNT(*) FROM reviews r WHERE r.acc_id = a.acc_id AND r.status = 'published') AS review_count
     FROM accommodations a
     JOIN destinations d ON d.dest_id = a.dest_id
     LEFT JOIN provider_profiles pp ON pp.user_id = a.provider_id
     LEFT JOIN users pu ON pu.user_id = a.provider_id
     WHERE a.acc_id = ?`,
    [accId]
  );
  return rows[0];
}

export async function findAllShort() {
  const [rows] = await db.execute(
    `SELECT a.acc_id, a.name, a.type, d.name AS dest_name, d.country
     FROM accommodations a
     JOIN destinations d ON d.dest_id = a.dest_id
     LEFT JOIN provider_profiles pp ON pp.user_id = a.provider_id
     LEFT JOIN users pu ON pu.user_id = a.provider_id
     ORDER BY a.type, a.name`
  );
  return rows;
}

export async function create(stay, providerId = null) {
  const [result] = await db.execute(
    `INSERT INTO accommodations
       (dest_id, provider_id, name, type, category, setting, price, max_guests, description, cancellation_policy,
        check_in_time, check_out_time, image, image_alt, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [stay.destId, providerId, stay.name, stay.type, stay.category, stay.setting, stay.price, stay.maxGuests || 9,
     stay.description, stay.cancellationPolicy || null, stay.checkInTime || null, stay.checkOutTime || null,
     stay.image, stay.imageAlt, stay.status === "hidden" ? "hidden" : "published"]
  );
  return result.insertId;
}

export async function update(accId, stay) {
  await db.execute(
    `UPDATE accommodations
     SET dest_id = ?, name = ?, type = ?, category = ?, setting = ?, price = ?, max_guests = ?,
         description = ?, cancellation_policy = ?, check_in_time = ?, check_out_time = ?, image = ?, image_alt = ?
     WHERE acc_id = ?`,
    [stay.destId, stay.name, stay.type, stay.category, stay.setting, stay.price, stay.maxGuests || 9,
     stay.description, stay.cancellationPolicy || null, stay.checkInTime || null, stay.checkOutTime || null,
     stay.image, stay.imageAlt, accId]
  );
}

export async function setStatus(accId, status) {
  await db.execute("UPDATE accommodations SET status = ? WHERE acc_id = ?", [status, accId]);
}

export async function findPublicById(accId) {
  const row = await findById(accId);
  if (!row || row.status !== "published") return undefined;
  if (row.provider_id) {
    const [[ok]] = await db.execute(
      `SELECT COUNT(*) AS n FROM provider_profiles p JOIN users u ON u.user_id = p.user_id
       WHERE p.user_id = ? AND p.status = 'approved' AND u.status = 'active' AND u.role = 'provider'`, [row.provider_id]);
    if (!ok.n) return undefined;
  }
  return row;
}

export async function findByProvider(providerId) {
  const [rows] = await db.execute(
    `SELECT a.acc_id, a.name, a.type, a.category, a.setting, a.price, a.max_guests, a.description,
            a.cancellation_policy, a.check_in_time, a.check_out_time, a.image, a.image_alt, a.status, a.created_at,
            d.dest_id, d.name AS dest_name, d.country, d.season,
            (SELECT COUNT(*) FROM bookings b WHERE b.acc_id = a.acc_id) AS booking_count,
            (SELECT COUNT(*) FROM bookings b WHERE b.acc_id = a.acc_id AND b.status = 'pending') AS pending_count
     FROM accommodations a JOIN destinations d ON d.dest_id = a.dest_id
     WHERE a.provider_id = ? ORDER BY a.acc_id DESC`,
    [providerId]
  );
  return rows;
}

export async function countByProvider(providerId) {
  const [[row]] = await db.execute("SELECT COUNT(*) AS n FROM accommodations WHERE provider_id = ?", [providerId]);
  return row.n;
}

export async function deleteById(accId) {
  await db.execute("DELETE FROM accommodations WHERE acc_id = ?", [accId]);
}

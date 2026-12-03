import db, { escapeLike } from "../utils/database.js";

const COLUMNS = `
  d.document_id, d.user_id, d.document_type, d.surname, d.given_names, d.document_number, d.number_fingerprint,
  d.issuing_country, d.nationality,
  DATE_FORMAT(d.date_of_birth, '%Y-%m-%d') AS date_of_birth,
  DATE_FORMAT(d.issue_date, '%Y-%m-%d') AS issue_date,
  DATE_FORMAT(d.expiry_date, '%Y-%m-%d') AS expiry_date,
  d.read_method, d.same_as_read, d.check_digits_valid, d.found_on_photo, d.ocr_details, d.auto_checks,
  d.review_reasons, d.status, d.document_file, d.document_back_file, d.selfie_file, d.liveness_steps,
  d.submitted_at, d.reviewed_at, d.review_note, d.decision_source, d.consent_at, d.biometric_consent_at, d.updated_at`;

export function parseJson(value) {
  if (value === null || value === undefined) return null;
  return typeof value === "string" ? JSON.parse(value) : value;
}

export async function findByUserId(userId) {
  const [rows] = await db.execute(`SELECT ${COLUMNS} FROM id_documents d WHERE d.user_id = ?`, [userId]);
  return rows[0];
}

export async function save(userId, documentType, details, checks, documentFile, extra = {}) {
  await db.execute(
    `INSERT INTO id_documents
       (user_id, document_type, surname, given_names, document_number, number_fingerprint, issuing_country, nationality,
        date_of_birth, issue_date, expiry_date, read_method, same_as_read, check_digits_valid, found_on_photo,
        ocr_details, document_file, document_back_file, consent_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) AS new
     ON DUPLICATE KEY UPDATE
       document_type = new.document_type, surname = new.surname, given_names = new.given_names,
       document_number = new.document_number, number_fingerprint = new.number_fingerprint,
       issuing_country = new.issuing_country, nationality = new.nationality, date_of_birth = new.date_of_birth,
       issue_date = new.issue_date, expiry_date = new.expiry_date, read_method = new.read_method,
       same_as_read = new.same_as_read, check_digits_valid = new.check_digits_valid,
       found_on_photo = new.found_on_photo, ocr_details = new.ocr_details, document_file = new.document_file,
       document_back_file = new.document_back_file, consent_at = new.consent_at,
       status = 'unverified', selfie_file = NULL, liveness_steps = NULL, submitted_at = NULL,
       reviewed_by = NULL, reviewed_at = NULL, review_note = NULL, auto_checks = NULL, review_reasons = NULL,
       decision_source = NULL, biometric_consent_at = NULL`,
    [
      userId, documentType, details.surname, details.givenNames, details.documentNumber, extra.numberFingerprint || null,
      details.issuingCountry, details.nationality || null, details.dateOfBirth, details.issueDate || null, details.expiryDate || null,
      checks.readMethod, checks.sameAsRead, checks.checkDigitsValid,
      checks.foundOnPhoto === null ? null : checks.foundOnPhoto.join(","),
      extra.ocrDetails ? JSON.stringify(extra.ocrDetails) : null,
      documentFile || null, extra.documentBackFile || null, extra.consentAt || new Date(),
    ]
  );
}

export async function deleteByUserId(userId) {
  const [result] = await db.execute("DELETE FROM id_documents WHERE user_id = ?", [userId]);
  return result.affectedRows > 0;
}

export async function submitSelfie(userId, selfieFile, livenessSteps) {
  const [result] = await db.execute(
    `UPDATE id_documents
     SET status = 'processing', selfie_file = ?, liveness_steps = ?, submitted_at = NOW(), biometric_consent_at = NOW(),
         reviewed_by = NULL, reviewed_at = NULL, review_note = NULL, auto_checks = NULL, review_reasons = NULL, decision_source = NULL
     WHERE user_id = ? AND status <> 'verified'`,
    [selfieFile, livenessSteps.length > 0 ? livenessSteps.join(",") : null, userId]
  );
  return result.affectedRows > 0;
}

export async function recordAutomatedResult(userId, status, autoChecks, reasons) {
  const verified = status === "verified";
  const [result] = await db.execute(
    `UPDATE id_documents
     SET status = ?, auto_checks = ?, review_reasons = ?,
         decision_source = IF(? , 'auto', NULL), reviewed_at = IF(?, NOW(), NULL),
         selfie_file = IF(?, NULL, selfie_file), liveness_steps = IF(?, NULL, liveness_steps),
         document_file = IF(?, NULL, document_file), document_back_file = IF(?, NULL, document_back_file)
     WHERE user_id = ? AND status = 'processing'`,
    [status, JSON.stringify(autoChecks), JSON.stringify(reasons), verified, verified, verified, verified, verified, verified, userId]
  );
  return result.affectedRows > 0;
}

export async function decide(userId, status, adminId, note) {
  const [result] = await db.execute(
    `UPDATE id_documents
     SET status = ?, selfie_file = NULL, liveness_steps = NULL,
         document_file = IF(? = 'verified', NULL, document_file),
         document_back_file = IF(? = 'verified', NULL, document_back_file),
         reviewed_by = ?, reviewed_at = NOW(), review_note = ?, decision_source = 'admin'
     WHERE user_id = ? AND status IN ('pending', 'processing')`,
    [status, status, status, adminId, note || null, userId]
  );
  return result.affectedRows > 0;
}

export async function isVerified(userId) {
  const [rows] = await db.execute(
    `SELECT COUNT(*) AS total FROM id_documents
     WHERE user_id = ? AND status = 'verified' AND (expiry_date IS NULL OR expiry_date >= CURDATE())`,
    [userId]
  );
  return rows[0].total > 0;
}

export async function findOthersWithNumber(fingerprint, userId) {
  if (!fingerprint) return [];
  const [rows] = await db.execute(
    "SELECT user_id, status FROM id_documents WHERE number_fingerprint = ? AND user_id <> ?",
    [fingerprint, userId]
  );
  return rows;
}

export async function findAllForAdmin(filters) {
  const conditions = [];
  const values = [];
  if (filters.status) { conditions.push("d.status = ?"); values.push(filters.status); }
  if (filters.search) {
    const pattern = "%" + escapeLike(filters.search) + "%";
    conditions.push("(CONCAT(u.first_name, ' ', u.last_name) LIKE ? OR u.email LIKE ? OR d.surname LIKE ?)");
    values.push(pattern, pattern, pattern);
  }
  const where = conditions.length > 0 ? "WHERE " + conditions.join(" AND ") : "";
  const offset = (filters.page - 1) * filters.limit;
  const [countRows] = await db.execute(`SELECT COUNT(*) AS total FROM id_documents d JOIN users u ON u.user_id = d.user_id ${where}`, values);
  const [rows] = await db.execute(
    `SELECT ${COLUMNS}, u.first_name, u.last_name, u.email, u.role, p.status AS provider_status
     FROM id_documents d
     JOIN users u ON u.user_id = d.user_id
     LEFT JOIN provider_profiles p ON p.user_id = d.user_id
     ${where}
     ORDER BY d.status IN ('pending','processing') DESC, COALESCE(d.submitted_at, d.updated_at), d.user_id
     LIMIT ? OFFSET ?`,
    [...values, filters.limit, offset]
  );
  return { rows, total: countRows[0].total };
}

export async function findOneForAdmin(userId) {
  const [rows] = await db.execute(
    `SELECT ${COLUMNS}, u.first_name, u.last_name, u.email, u.role, p.status AS provider_status,
            r.first_name AS reviewer_first_name
     FROM id_documents d
     JOIN users u ON u.user_id = d.user_id
     LEFT JOIN provider_profiles p ON p.user_id = d.user_id
     LEFT JOIN users r ON r.user_id = d.reviewed_by
     WHERE d.user_id = ?`,
    [userId]
  );
  return rows[0];
}

export async function countPending() {
  const [rows] = await db.execute("SELECT COUNT(*) AS total FROM id_documents WHERE status IN ('pending', 'processing')");
  return rows[0].total;
}

export async function filesInUse() {
  const [rows] = await db.execute("SELECT document_file, document_back_file, selfie_file FROM id_documents");
  return rows;
}

export async function purgeOldReviewData(days) {
  const [result] = await db.execute(
    `UPDATE id_documents SET ocr_details = NULL, auto_checks = NULL
     WHERE status IN ('verified', 'rejected') AND reviewed_at < NOW() - INTERVAL ? DAY
       AND (ocr_details IS NOT NULL OR auto_checks IS NOT NULL)`,
    [days]
  );
  return result.affectedRows;
}

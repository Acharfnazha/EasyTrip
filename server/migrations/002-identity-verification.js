import { fingerprint } from "../utils/secrets.js";

export const description = "Identity verification: statuses, OCR data, automated checks, consent, duplicate detection";

export async function up(h) {
  await h.modifyColumn("id_documents", "status",
    "ENUM('unverified','processing','pending','info_required','verified','rejected') NOT NULL DEFAULT 'unverified'",
    "enum('unverified','processing','pending','info_required','verified','rejected')");

  await h.addColumn("id_documents", "issue_date", "DATE NULL AFTER date_of_birth");
  await h.addColumn("id_documents", "ocr_details", "JSON NULL AFTER found_on_photo");
  await h.addColumn("id_documents", "auto_checks", "JSON NULL AFTER ocr_details");
  await h.addColumn("id_documents", "review_reasons", "JSON NULL AFTER auto_checks");
  await h.addColumn("id_documents", "decision_source", "ENUM('auto','admin') NULL AFTER review_note");
  await h.addColumn("id_documents", "consent_at", "DATETIME NULL AFTER decision_source");
  await h.addColumn("id_documents", "biometric_consent_at", "DATETIME NULL AFTER consent_at");
  await h.addColumn("id_documents", "document_back_file", "VARCHAR(100) NULL AFTER document_file");
  await h.addColumn("id_documents", "number_fingerprint", "CHAR(64) NULL AFTER document_number");
  await h.addIndex("id_documents", "idx_id_documents_number_fp", "KEY idx_id_documents_number_fp (number_fingerprint)");

  const rows = await h.query("SELECT document_id, document_type, issuing_country, document_number FROM id_documents WHERE number_fingerprint IS NULL");
  for (const row of rows) {
    await h.query("UPDATE id_documents SET number_fingerprint = ? WHERE document_id = ?", [
      fingerprint("document-number", `${row.document_type}|${row.issuing_country}|${row.document_number}`), row.document_id,
    ]);
  }
}

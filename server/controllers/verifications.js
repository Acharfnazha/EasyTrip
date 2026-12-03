import * as IdDocument from "../models/id-document.js";
import * as User from "../models/user.js";
import { checkVerificationFilters, checkVerificationDecision } from "../validators/admin.js";
import { hasErrors, readPositiveInt, today } from "../validators/common.js";
import { DOCUMENT_TYPES } from "../validators/id-document.js";
import { readSelfie, deleteSelfie, LIVENESS_STEPS } from "../utils/selfie.js";
import { readDocumentPhoto, deleteDocumentPhoto } from "../utils/document-photo.js";
import { verificationStage } from "../utils/verification-stage.js";
import { audit } from "../utils/audit.js";
import * as notices from "../utils/notices.js";

function verificationJson(row, full) {
  const stage = verificationStage(row.status, row.role, row.provider_status);
  const json = {
    userId: row.user_id,
    user: { name: (row.first_name + " " + row.last_name).trim(), email: row.email, role: row.role },
    providerStatus: row.provider_status || null,
    documentType: row.document_type,
    documentTypeName: DOCUMENT_TYPES[row.document_type],
    surname: row.surname,
    givenNames: row.given_names,
    documentNumber: row.document_number,
    issuingCountry: row.issuing_country,
    nationality: row.nationality,
    dateOfBirth: row.date_of_birth,
    issueDate: row.issue_date,
    expiryDate: row.expiry_date,
    expired: row.expiry_date !== null && row.expiry_date < today(),
    readMethod: row.read_method,
    sameAsRead: row.same_as_read === null ? null : Boolean(row.same_as_read),
    checkDigitsValid: row.check_digits_valid === null ? null : Boolean(row.check_digits_valid),
    foundOnPhoto: row.found_on_photo === null ? null : row.found_on_photo.split(",").filter(Boolean),
    status: row.status,
    stage: stage.key,
    stageLabel: stage.label,
    hasDocumentPhoto: Boolean(row.document_file),
    hasBackPhoto: Boolean(row.document_back_file),
    hasSelfie: Boolean(row.selfie_file),
    livenessSteps: row.selfie_file && row.liveness_steps ? row.liveness_steps.split(",") : [],
    reviewReasons: IdDocument.parseJson(row.review_reasons) || [],
    submittedAt: row.submitted_at,
    reviewedAt: row.reviewed_at,
    reviewedBy: row.reviewer_first_name || null,
    reviewNote: row.review_note,
    decisionSource: row.decision_source,
    consentAt: row.consent_at,
    biometricConsentAt: row.biometric_consent_at,
  };
  if (full) {
    json.ocr = IdDocument.parseJson(row.ocr_details);
    json.automatedChecks = IdDocument.parseJson(row.auto_checks);
  }
  return json;
}

function readUserId(req, res) {
  const id = readPositiveInt(req.params.userId);
  if (!id) res.status(400).json({ error: "The user id must be a whole number of 1 or more." });
  return id;
}

function notFound(res) {
  res.status(404).json({ error: "This user has no saved identity document." });
}

export async function listVerifications(req, res) {
  const { data, errors } = checkVerificationFilters(req.query);
  if (hasErrors(errors)) return res.status(400).json({ error: "Some list values are wrong.", fields: errors });
  const { rows, total } = await IdDocument.findAllForAdmin(data);
  res.json({
    verifications: rows.map((row) => verificationJson(row, false)),
    pagination: { page: data.page, limit: data.limit, total, totalPages: Math.ceil(total / data.limit) },
  });
}

export async function getVerification(req, res) {
  const userId = readUserId(req, res);
  if (!userId) return;
  const row = await IdDocument.findOneForAdmin(userId);
  if (!row) return notFound(res);
  await audit(req, "identity.viewed", "user", userId);
  res.json({ verification: verificationJson(row, true) });
}

export async function getSelfie(req, res) {
  const userId = readUserId(req, res);
  if (!userId) return;
  const frame = req.query.frame === undefined ? null : String(req.query.frame);
  if (frame !== null && !LIVENESS_STEPS.includes(frame)) {
    return res.status(400).json({ error: "frame must be one of: " + LIVENESS_STEPS.join(", ") + "." });
  }
  const row = await IdDocument.findOneForAdmin(userId);
  if (!row || !row.selfie_file) return res.status(404).json({ error: "There is no selfie to show (it is deleted once a decision is made)." });
  const photo = await readSelfie(row.selfie_file, frame);
  if (!photo) return res.status(404).json({ error: "The selfie's file is missing. Ask the customer to send it again." });
  if (!frame) await audit(req, "identity.selfie_viewed", "user", userId);
  res.set({ "Cache-Control": "no-store", "Content-Type": photo.type, "X-Content-Type-Options": "nosniff" });
  res.send(photo.buffer);
}

export async function getDocumentPhoto(req, res) {
  const userId = readUserId(req, res);
  if (!userId) return;
  const back = req.query.side === "back";
  const row = await IdDocument.findOneForAdmin(userId);
  const name = row && (back ? row.document_back_file : row.document_file);
  if (!name) return res.status(404).json({ error: "There is no photo of this document (it is deleted once the identity is verified)." });
  const photo = await readDocumentPhoto(name);
  if (!photo) return res.status(404).json({ error: "The document photo's file is missing. Ask the customer to scan the document again." });
  await audit(req, "identity.document_photo_viewed", "user", userId, { side: back ? "back" : "front" });
  res.set({ "Cache-Control": "no-store", "Content-Type": photo.type, "X-Content-Type-Options": "nosniff" });
  res.send(photo.buffer);
}

export async function decideVerification(req, res) {
  const userId = readUserId(req, res);
  if (!userId) return;
  const { data, errors } = checkVerificationDecision(req.body || {});
  if (hasErrors(errors)) return res.status(400).json({ error: "Please correct the highlighted fields.", fields: errors });

  const row = await IdDocument.findOneForAdmin(userId);
  if (!row) return notFound(res);
  if (!["pending", "processing"].includes(row.status)) {
    return res.status(409).json({ error: `Only an application waiting for a review can be decided. This one is ${row.status}.` });
  }
  if (data.decision === "approve" && row.expiry_date !== null && row.expiry_date < today()) {
    return res.status(409).json({ error: "This document has expired, so it can't be approved. Reject it and ask for a valid one." });
  }

  const status = { approve: "verified", reject: "rejected", request_info: "info_required" }[data.decision];
  if (!(await IdDocument.decide(userId, status, req.user.user_id, data.note))) {
    return res.status(409).json({ error: "Another admin decided this a moment ago. Reload the list." });
  }
  deleteSelfie(row.selfie_file);
  if (status === "verified") {
    deleteDocumentPhoto(row.document_file);
    deleteDocumentPhoto(row.document_back_file);
  }
  await audit(req, `identity.${data.decision}`, "user", userId, { note: data.note || null });

  const user = await User.findById(userId);
  if (status === "verified") notices.identityVerified(user, user.role === "provider", `${row.document_id}:${Date.now()}`);
  else notices.identityDecision(user, status, data.note);

  const name = (row.first_name + " " + row.last_name).trim();
  const messages = {
    verified: row.role === "provider"
      ? `${name}'s identity is verified. Their business application still needs its own approval (Providers).`
      : `${name}'s identity is verified. They can now book stays and buy tickets.`,
    rejected: `${name}'s verification was rejected. They were emailed the reason and can try again.`,
    info_required: `${name} was asked for more information by email.`,
  };
  res.json({ message: messages[status], verification: verificationJson(await IdDocument.findOneForAdmin(userId), true) });
}

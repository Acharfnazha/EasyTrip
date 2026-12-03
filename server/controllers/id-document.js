import crypto from "crypto";
import { states } from "mrz";
import config from "../config.js";
import * as IdDocument from "../models/id-document.js";
import * as Provider from "../models/provider.js";
import { readDocument, expectedFields } from "../utils/document-reader.js";
import { detailTokens } from "../utils/printed-text.js";
import { DOCUMENT_TYPES, checkDocumentDetails, readDocumentType, today } from "../validators/id-document.js";
import { hasErrors } from "../validators/common.js";
import { saveSelfie, deleteSelfie, readSelfie, LIVENESS_STEPS } from "../utils/selfie.js";
import { saveScanPhoto, keepScanPhoto, deleteDocumentPhoto, deleteOldScanPhotos, readDocumentPhoto } from "../utils/document-photo.js";
import { runAutomatedChecks } from "../utils/identity-checks.js";
import { documentIndicators } from "../utils/document-forensics.js";
import { crossCheck } from "../utils/cross-check.js";
import { verificationStage } from "../utils/verification-stage.js";
import { encrypt, decrypt, fingerprint as secretFingerprint } from "../utils/secrets.js";
import { audit } from "../utils/audit.js";
import * as notices from "../utils/notices.js";

const SCAN_VALID_MINUTES = 30;
const MAX_PHOTO_TOKENS = 600;
const WITH_ARTICLE = { passport: "a passport", id_card: "an ID card", driving_licence: "a driving licence" };

const NOT_PROOF =
  "A correct reading does not prove that the document is genuine or that it belongs to you: " +
  "your identity is verified only after the verification checks, including a review by our team when needed.";
const NOTICES = {
  machine_code: "These details were read from the document's machine-readable zone (MRZ) and its printed text. Check each one against your document. " + NOT_PROOF,
  typed: "This document has no machine-readable zone, so the details were read from its printed text. Check every detail, " +
    "and type what is missing or wrong exactly as printed. " + NOT_PROOF,
};

function fingerprint(userId, text) {
  return crypto.createHmac("sha256", config.sessionSecret).update(userId + "|" + text).digest("hex");
}
function detailsFingerprint(userId, documentType, details) {
  return fingerprint(userId, [documentType, details.surname, details.givenNames, details.documentNumber,
    details.issuingCountry, details.nationality, details.dateOfBirth, details.expiryDate].join("|"));
}
function tokenFingerprint(userId, token) {
  return fingerprint(userId, "token|" + token).slice(0, 16);
}
export function numberFingerprint(documentType, issuingCountry, documentNumber) {
  return secretFingerprint("document-number", `${documentType}|${issuingCountry}|${documentNumber}`);
}

function safeError(step, error) {
  return new Error(`ID document ${step} failed (${(error && (error.code || error.name)) || "unknown error"})`);
}

function countryName(code) {
  const name = code ? states[code] : "";
  return name ? name.split(",")[0].replace(/ \(the\)$/, "") : "";
}

function documentJson(row, user) {
  const typed = row.read_method === "typed";
  const tokens = detailTokens({
    surname: row.surname, givenNames: row.given_names, documentNumber: row.document_number,
    dateOfBirth: row.date_of_birth, expiryDate: row.expiry_date,
  });
  const stage = verificationStage(row.status, user.role, user.provider_status);
  return {
    documentType: row.document_type,
    documentTypeName: DOCUMENT_TYPES[row.document_type],
    surname: row.surname,
    givenNames: row.given_names,
    documentNumberEnd: row.document_number.slice(-3),
    issuingCountry: row.issuing_country,
    issuingCountryName: countryName(row.issuing_country),
    nationality: row.nationality,
    nationalityName: countryName(row.nationality),
    dateOfBirth: row.date_of_birth,
    issueDate: row.issue_date,
    expiryDate: row.expiry_date,
    expired: row.expiry_date !== null && row.expiry_date < today(),
    readMethod: row.read_method,
    sameAsRead: typed ? null : Boolean(row.same_as_read),
    checkDigitsValid: typed ? null : Boolean(row.check_digits_valid),
    foundOnPhoto: typed ? (row.found_on_photo || "").split(",").filter(Boolean) : null,
    checkedOnPhoto: typed ? Object.keys(tokens).filter((detail) => tokens[detail].length > 0) : null,
    status: row.status,
    stage: stage.key,
    stageLabel: stage.label,
    verified: row.status === "verified",
    livenessChecked: Boolean(row.liveness_steps) && row.liveness_steps.split(",").length === LIVENESS_STEPS.length,
    reviewNote: ["rejected", "info_required"].includes(row.status) ? row.review_note : null,
    decisionSource: row.decision_source,
    submittedAt: row.submitted_at,
    reviewedAt: row.reviewed_at,
    updatedAt: row.updated_at,
  };
}

function scanProblem(result, documentType) {
  const quality = (result.quality || []).flatMap((q) => (q && q.problems) || []);
  const retake = quality.includes("blurry") ? " The photo looks blurry: hold the phone steady and tap to focus."
    : quality.includes("glare") ? " There is glare on the document: tilt it away from the light." : "";
  switch (result.status) {
    case "no-code":
      return "We couldn't read the machine-readable zone at the bottom of the passport's photo page (the two lines of " +
        "letters, numbers and < signs). Retake the photo of the whole photo page, flat, in good light and in focus." + retake;
    case "unsupported":
      return `This looks like ${result.what}. Only passports, ID cards and driving licences are accepted.`;
    case "wrong-type":
      return `This looks like ${WITH_ARTICLE[result.documentType]}, not ${WITH_ARTICLE[documentType]}. Choose "${DOCUMENT_TYPES[result.documentType]}" and try again.`;
    case "has-code":
      return "This photo has a machine-readable zone, so it is a passport or an ID card, not a driving licence. Choose the right type and try again.";
    case "no-text":
      return "We couldn't read a document on this photo. Retake a photo of the whole document, flat, in good light and in focus." + retake;
    default:
      return "The photo couldn't be read. Please try another photo.";
  }
}

export async function scanDocument(req, res) {
  const images = [req.file.buffer, req.backFile ? req.backFile.buffer : null];
  const types = [req.file.mimetype, req.backFile ? req.backFile.mimetype : null];
  req.file.buffer = null;
  if (req.backFile) req.backFile.buffer = null;

  if (String(req.body.consent) !== "true") {
    const message = "Please confirm that you agree to the processing of your identity document for verification.";
    return res.status(400).json({ error: message, fields: { consent: message } });
  }
  const documentType = readDocumentType(req.body.documentType);
  if (!documentType) {
    const message = "Choose a passport, an ID card or a driving licence.";
    return res.status(400).json({ error: message, fields: { documentType: message } });
  }

  let result;
  try {
    result = await readDocument(images.filter(Boolean), documentType);
  } catch (error) {
    throw safeError("scan", error);
  }
  if (result.status !== "read" && result.status !== "typed") {
    return res.status(422).json({
      reason: result.status,
      detectedType: result.status === "wrong-type" ? result.documentType : undefined,
      error: scanProblem(result, documentType),
      retake: true,
    });
  }

  if (result.swapped && images[1]) {
    images.reverse();
    types.reverse();
  }
  const indicators = [];
  for (const image of images.filter(Boolean)) indicators.push(await documentIndicators(image).catch(() => ({ signs: [] })));

  const previous = req.session.documentScan;
  if (previous) {
    deleteDocumentPhoto(previous.photoFile);
    deleteDocumentPhoto(previous.backFile);
  }
  deleteOldScanPhotos();
  let photoFile = null;
  let backFile = null;
  try {
    photoFile = await saveScanPhoto(images[0], types[0]);
    if (images[1]) backFile = await saveScanPhoto(images[1], types[1]);
  } catch (error) {
    deleteDocumentPhoto(photoFile);
    throw safeError("photo save", error);
  }

  const userId = req.user.user_id;
  const ocrRecord = {
    readMethod: result.status === "read" ? "machine_code" : "typed",
    extracted: result.details,
    confidence: result.confidence,
    sources: result.sources,
    missing: result.missing,
    quality: result.quality,
    rotated: result.rotated,
    ocrConfidence: result.ocrConfidence,
    checks: result.checks,
    engine: result.engine,
    sides: result.sides,
    swapped: result.swapped,
    extra: result.extra,
    fieldStatus: result.fieldStatus,
    indicators,
    photos: images[1] ? 2 : 1,
    readAt: new Date().toISOString(),
  };
  req.session.documentScan = {
    documentType,
    readMethod: ocrRecord.readMethod,
    fingerprint: result.status === "read" ? detailsFingerprint(userId, documentType, checkDocumentDetails(result.details, documentType).data) : null,
    checkDigitsValid: result.status === "read" ? result.checks.checkDigitsValid : null,
    photoTokens: result.tokens.slice(0, MAX_PHOTO_TOKENS).map((token) => tokenFingerprint(userId, token)),
    ocr: encrypt(Buffer.from(JSON.stringify(ocrRecord)), "session-ocr").toString("base64"),
    photoFile,
    backFile,
    scannedAt: Date.now(),
  };

  const expected = expectedFields(documentType);
  res.json({
    documentType,
    documentTypeName: DOCUMENT_TYPES[documentType],
    readMethod: ocrRecord.readMethod,
    details: result.details,
    confidence: result.confidence,
    sources: result.sources,
    missing: result.missing,
    expectedFields: expected,
    filled: expected.filter((field) => result.details[field]).length,
    quality: result.quality,
    checks: result.checks || null,
    warnings: result.warnings,
    sides: result.sides,
    swapped: result.swapped,
    engine: result.engine,
    fieldStatus: result.fieldStatus,
    notice: NOTICES[ocrRecord.readMethod],
    diagnostics: process.env.NODE_ENV === "development" ? result.diagnostics : undefined,
  });
}

export async function saveDocument(req, res) {
  const scan = req.session.documentScan;
  if (!scan || Date.now() - scan.scannedAt > SCAN_VALID_MINUTES * 60 * 1000) {
    return res.status(400).json({ error: "Scan your document first, then check the details and save them." });
  }
  const { data, errors } = checkDocumentDetails(req.body || {}, scan.documentType);
  if (hasErrors(errors)) {
    return res.status(400).json({ error: "Please correct the highlighted fields.", fields: errors });
  }

  const userId = req.user.user_id;
  const onPhoto = new Set(scan.photoTokens || []);
  const found = Object.entries(detailTokens(data))
    .filter(([, tokens]) => tokens.length > 0 && tokens.every((token) => onPhoto.has(tokenFingerprint(userId, token))))
    .map(([detail]) => detail);
  const checks = scan.readMethod === "machine_code"
    ? { readMethod: "machine_code", sameAsRead: detailsFingerprint(userId, scan.documentType, data) === scan.fingerprint, checkDigitsValid: scan.checkDigitsValid, foundOnPhoto: null }
    : { readMethod: "typed", sameAsRead: null, checkDigitsValid: null, foundOnPhoto: found };

  let ocrDetails = null;
  try {
    ocrDetails = JSON.parse(decrypt(Buffer.from(scan.ocr, "base64"), "session-ocr").toString("utf8"));
    ocrDetails.editedFields = Object.keys(ocrDetails.extracted || {}).filter((field) =>
      (ocrDetails.extracted[field] || "") !== (data[field] || "") && (ocrDetails.extracted[field] || data[field]));
    if (scan.readMethod === "machine_code") ocrDetails.foundOnPhoto = found;
    ocrDetails.crossCheck = crossCheck(ocrDetails.extracted || {}, ocrDetails.confidence || {}, data);
  } catch (error) {
    ocrDetails = null;
  }
  if (scan.readMethod === "machine_code" && ocrDetails?.extracted?.expiryDate && !data.expiryDate) {
    return res.status(400).json({ error: "Please correct the highlighted fields.", fields: { expiryDate: "The machine-readable zone of this document shows an expiry date: enter it." } });
  }

  const before = await IdDocument.findByUserId(userId);
  let documentFile = null;
  let backFile = null;
  try {
    documentFile = await keepScanPhoto(scan.photoFile);
    backFile = await keepScanPhoto(scan.backFile);
    await IdDocument.save(userId, scan.documentType, data, checks, documentFile, {
      ocrDetails,
      numberFingerprint: numberFingerprint(scan.documentType, data.issuingCountry, data.documentNumber),
      documentBackFile: backFile,
      consentAt: new Date(),
    });
  } catch (error) {
    deleteDocumentPhoto(documentFile);
    deleteDocumentPhoto(backFile);
    throw safeError("save", error);
  }
  if (before) {
    deleteSelfie(before.selfie_file);
    if (before.document_file !== documentFile) deleteDocumentPhoto(before.document_file);
    if (before.document_back_file && before.document_back_file !== backFile) deleteDocumentPhoto(before.document_back_file);
  }
  delete req.session.documentScan;
  await audit(req, "identity.document_saved", "user", userId, { documentType: scan.documentType, readMethod: scan.readMethod });

  const row = await IdDocument.findByUserId(userId);
  res.json({
    message: `Your ${DOCUMENT_TYPES[scan.documentType]} details were saved. Next, take your selfie to complete the verification.`,
    document: documentJson(row, req.user),
    notice: NOTICES[row.read_method],
  });
}

export async function getDocument(req, res) {
  const row = await IdDocument.findByUserId(req.user.user_id);
  const stage = verificationStage(row ? row.status : null, req.user.role, req.user.provider_status);
  res.json({
    document: row ? documentJson(row, req.user) : null,
    stage: stage.key,
    stageLabel: stage.label,
    notice: row ? NOTICES[row.read_method] : NOT_PROOF,
  });
}

export async function deleteDocument(req, res) {
  const before = await IdDocument.findByUserId(req.user.user_id);
  const deleted = await IdDocument.deleteByUserId(req.user.user_id);
  if (before) {
    deleteSelfie(before.selfie_file);
    deleteDocumentPhoto(before.document_file);
    deleteDocumentPhoto(before.document_back_file);
  }
  if (req.session.documentScan) {
    deleteDocumentPhoto(req.session.documentScan.photoFile);
    deleteDocumentPhoto(req.session.documentScan.backFile);
  }
  delete req.session.documentScan;
  if (!deleted) return res.status(404).json({ error: "There is no saved identity document." });
  await audit(req, "identity.document_deleted", "user", req.user.user_id);
  res.json({ message: "Your identity document and its photos were deleted." });
}

export async function submitSelfie(req, res) {
  const userId = req.user.user_id;
  const photos = req.photos;
  req.photos = null;
  if (String(req.body && req.body.consent) !== "true") {
    const message = "Please confirm that you agree to the processing of your face images for identity verification.";
    return res.status(400).json({ error: message, fields: { consent: message } });
  }
  const row = await IdDocument.findByUserId(userId);
  if (!row) return res.status(400).json({ error: "Save your identity document first, then send your selfie." });
  if (row.status === "verified") return res.status(409).json({ error: "Your identity is already verified." });
  if (row.status === "processing" || row.status === "pending") {
    return res.status(409).json({ error: "Your verification is already being reviewed. We will email you when it is done." });
  }
  if (row.expiry_date !== null && row.expiry_date < today()) {
    return res.status(400).json({ error: "This document has expired. Scan a valid document first." });
  }
  const steps = LIVENESS_STEPS.filter((step) => photos[step]);
  if (steps.length > 0 && steps.length < LIVENESS_STEPS.length) {
    return res.status(400).json({ error: "The camera check is incomplete. Do every movement again, then send." });
  }

  let file;
  try {
    file = await saveSelfie(photos);
  } catch (error) {
    throw safeError("selfie save", error);
  }
  if (!(await IdDocument.submitSelfie(userId, file, steps))) {
    deleteSelfie(file);
    return res.status(409).json({ error: "Your document changed while the photo was sent. Reload the page and try again." });
  }
  deleteSelfie(row.selfie_file);

  const saved = await IdDocument.findByUserId(userId);
  let outcome;
  try {
    const documentPhoto = saved.document_file ? await readDocumentPhoto(saved.document_file) : null;
    const selfie = await readSelfie(file);
    const frames = {};
    for (const step of steps) {
      const frame = await readSelfie(file, step);
      if (frame) frames[step] = frame.buffer;
    }
    outcome = await runAutomatedChecks(req.user, saved, { documentPhoto: documentPhoto && documentPhoto.buffer, selfie: selfie && selfie.buffer, frames });
  } catch (error) {
    console.error(`Automated identity checks failed (${error.code || error.name}).`);
    outcome = { status: "pending", checks: [], reasons: [{ id: "system", label: "Automated checks", result: "fail", detail: "The automated checks could not run." }] };
  }
  await IdDocument.recordAutomatedResult(userId, outcome.status, { checks: outcome.checks, summary: outcome.summary, face: outcome.face || null, ranAt: outcome.ranAt }, outcome.reasons);
  await audit(req, "identity.submitted", "user", userId, { result: outcome.status, summary: outcome.summary });

  const isProvider = req.user.role === "provider";
  if (outcome.status === "verified") {
    deleteSelfie(file);
    deleteDocumentPhoto(saved.document_file);
    deleteDocumentPhoto(saved.document_back_file);
    notices.identityVerified(req.user, isProvider, `${saved.document_id}:${Date.now()}`);
  } else {
    notices.verificationSubmitted(req.user, outcome.reasons.filter((reason) => reason.result !== "info").map((reason) => reason.label));
  }

  const after = await IdDocument.findByUserId(userId);
  const profile = isProvider ? await Provider.findByUser(userId) : null;
  res.json({
    message: outcome.status === "verified"
      ? (isProvider ? "Your identity is verified. Your business application still needs our team's approval." : "Your identity is verified.")
      : "Thank you. Your verification was submitted and is now being reviewed by our team, usually within one business day. We will email you the result.",
    document: documentJson(after, { ...req.user, provider_status: profile ? profile.status : null }),
  });
}

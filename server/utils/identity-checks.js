import config from "../config.js";
import * as IdDocument from "../models/id-document.js";
import { compareFaces, biometricProviderConfigured } from "./biometrics.js";
import { detailTokens } from "./printed-text.js";
import { today } from "../validators/common.js";
import { expectedFields } from "./document-reader.js";

const MIN_FIELD_CONFIDENCE = 0.85;

function plainLatin(text) {
  return String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().replace(/[^A-Z ]/g, " ").replace(/\s+/g, " ").trim();
}

function nameCheck(user, document) {
  const docWords = new Set(plainLatin(`${document.given_names} ${document.surname}`).split(" ").filter(Boolean));
  if (docWords.size === 0) return { result: "not_evaluated", detail: "The document's names are not in Latin letters; a person must compare them with the account." };
  const accountWords = plainLatin(`${user.first_name} ${user.last_name}`).split(" ").filter((word) => word.length > 1);
  const missing = accountWords.filter((word) => !docWords.has(word));
  return missing.length === 0
    ? { result: "pass", detail: "The account's name matches the document." }
    : { result: "fail", detail: `The account's name doesn't match the document (${missing.length} word(s) differ).` };
}

export async function runAutomatedChecks(user, document, photos = {}) {
  const checks = [];
  const add = (id, label, result, detail) => checks.push({ id, label, result, detail });
  const ocr = IdDocument.parseJson(document.ocr_details) || {};

  const expected = expectedFields(document.document_type).filter((field) => field !== "expiryDate");
  const values = {
    surname: document.surname, givenNames: document.given_names, documentNumber: document.document_number,
    issuingCountry: document.issuing_country, nationality: document.nationality, dateOfBirth: document.date_of_birth,
  };
  const empty = expected.filter((field) => !values[field] && field !== "givenNames");
  add("required_fields", "Required details present", empty.length === 0 ? "pass" : "fail",
    empty.length === 0 ? "Every required detail is present." : `Missing: ${empty.join(", ")}.`);

  const readExpiry = document.read_method === "machine_code" ? (ocr.extracted || {}).expiryDate || null : null;
  const expired = (document.expiry_date !== null && document.expiry_date < today()) || (readExpiry !== null && readExpiry < today());
  add("not_expired", "Document not expired", expired ? "fail" : "pass",
    readExpiry && readExpiry !== document.expiry_date ? `The MRZ says it expires on ${readExpiry}; the user saved ${document.expiry_date || "no expiry date"}.`
      : document.expiry_date ? `Expires on ${document.expiry_date}.` : "The document has no expiry date (declared by the user).");
  if (document.expiry_date === null && document.document_type !== "passport") {
    add("no_expiry_declared", "No expiry date", "warn", "The user declared that the document never expires: confirm it on the photo.");
  }

  if (document.read_method === "machine_code") {
    add("mrz_check_digits", "MRZ check digits", document.check_digits_valid ? "pass" : "fail",
      document.check_digits_valid ? "Every check digit of the machine-readable zone is correct." : "Some check digits of the machine-readable zone are wrong.");
    add("unchanged_from_mrz", "Details unchanged from the MRZ", document.same_as_read ? "pass" : "warn",
      document.same_as_read ? "The user saved exactly what the MRZ says." : "The user changed some details that were read from the MRZ.");
  } else {
    const tokens = detailTokens({
      surname: document.surname, givenNames: document.given_names, documentNumber: document.document_number,
      dateOfBirth: document.date_of_birth, expiryDate: document.expiry_date,
    });
    const checkable = Object.keys(tokens).filter((detail) => tokens[detail].length > 0);
    const found = (document.found_on_photo || "").split(",").filter(Boolean);
    const notFound = checkable.filter((detail) => !found.includes(detail));
    add("printed_text_match", "Details found on the photo", notFound.length === 0 ? "pass" : "fail",
      notFound.length === 0 ? "Every typed detail was found in the photo's printed text." : `Not found on the photo: ${notFound.join(", ")}.`);
  }
  const confidences = ocr.confidence || {};
  const low = Object.entries(confidences).filter(([, value]) => value < MIN_FIELD_CONFIDENCE).map(([field]) => field);
  const notRead = (ocr.missing || []);
  add("ocr_confidence", "Reading confidence", low.length === 0 && notRead.length === 0 ? "pass" : "warn",
    low.length === 0 && notRead.length === 0 ? "Every detail was read with high confidence."
      : [low.length ? `Low confidence: ${low.join(", ")}.` : "", notRead.length ? `Not readable on the photo (typed by the user): ${notRead.join(", ")}.` : ""].join(" ").trim());
  const quality = (ocr.quality || []).flatMap((measured) => (measured && measured.problems) || []);
  add("image_quality", "Photo quality", quality.length === 0 ? "pass" : "warn",
    quality.length === 0 ? "No quality problem was detected." : `Problems: ${[...new Set(quality)].join(", ")}.`);

  const name = nameCheck(user, document);
  add("name_matches_account", "Name matches the account", name.result, name.detail);
  const others = await IdDocument.findOthersWithNumber(document.number_fingerprint, document.user_id);
  add("duplicate_document", "Document not used by another account", others.length === 0 ? "pass" : "fail",
    others.length === 0 ? "No other account has this document." : `${others.length} other account(s) saved the same document number.`);

  const cross = ocr.crossCheck;
  if (cross) {
    add("user_corrections", "Confirmed details vs the original reading",
      cross.strongChanges.length ? "fail" : cross.changed.length ? "warn" : "pass",
      cross.strongChanges.length ? `Confidently read details were changed by the user: ${cross.strongChanges.join(", ")}.`
        : cross.changed.length ? `Details changed by the user: ${cross.changed.join(", ")}.`
        : "The user kept the details as read (or only made small corrections).");
  }
  const consistency = (ocr.checks && ocr.checks.consistency) || [];
  if (consistency.length) {
    const differ = consistency.filter((item) => !item.same);
    add("front_back_consistency", "MRZ agrees with the printed text", differ.length ? "fail" : "pass",
      differ.length ? `They disagree on: ${differ.map((item) => item.field).join(", ")}.` : "The MRZ and the printed text give the same values.");
  }
  if (ocr.swapped) add("sides", "Front and back", "warn", "The user sent the two sides the other way round; they were swapped automatically.");

  const face = await compareFaces(document, photos);
  add("face_match", "Selfie matches the document portrait",
    face.result === "inconclusive" ? "warn" : face.result,
    face.reason || "");
  const liveness = face.liveness || { result: "not_evaluated", detail: "" };
  add("movement_check", "Camera movement check (verified on the server)", liveness.result === "not_evaluated" ? "fail" : liveness.result, liveness.detail);
  add("presentation_attack", "Presentation-attack (anti-spoofing) detection", "not_evaluated",
    "No validated anti-spoofing model is integrated: a printed photo, a screen, a video replay or a mask is not detected automatically. A person must look at the photos.");
  const indicators = (ocr.indicators || []).flatMap((one) => one.signs || []);
  add("document_authenticity", "Document authenticity", indicators.length ? "warn" : "not_evaluated",
    indicators.length ? `Warning signs: ${indicators.join(" ")}`
      : "No warning sign was found in the photo files, but authenticity can't be confirmed from a photo (security features, chip). A correct MRZ checksum is not proof either.");

  const failed = checks.filter((check) => check.result === "fail");
  const unresolved = checks.filter((check) => check.result !== "pass");
  const policyOn = config.identity.autoApprove && config.identity.faceMatchValidated && biometricProviderConfigured();
  const autoApprove = policyOn && unresolved.length === 0;
  const reasons = unresolved.map((check) => ({ id: check.id, label: check.label, result: check.result, detail: check.detail }));
  if (!policyOn) {
    reasons.unshift({ id: "policy", label: "Manual review policy", result: "info",
      detail: "Automatic approval is off (it needs ID_AUTO_APPROVE=on, ID_FACE_MATCH_VALIDATED=true after an evaluation on real data, and a passing anti-spoofing check)." });
  }
  return {
    status: autoApprove ? "verified" : "pending",
    checks,
    reasons,
    face: { provider: face.provider, result: face.result, score: face.score ?? null, heldDocumentScore: face.heldDocumentScore ?? null, liveness: liveness.measures || null },
    summary: { passed: checks.filter((check) => check.result === "pass").length, failed: failed.length, total: checks.length },
    ranAt: new Date().toISOString(),
  };
}

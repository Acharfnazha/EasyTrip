import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import sharp from "sharp";
import { readDocument, closeDocumentReader, printedEngine } from "../server/utils/document-reader.js";
import { paddleAvailable, reverseArabic } from "../server/utils/ocr/paddle.js";
import { sideScores, countryIn, extraDetails } from "../server/utils/printed-text.js";
import { estimateSkew } from "../server/utils/ocr/image-prep.js";
import { crossCheck } from "../server/utils/cross-check.js";
import { documentIndicators } from "../server/utils/document-forensics.js";
import { faceModelsAvailable, detectFaces } from "../server/utils/face/face.js";
import config from "../server/config.js";
import { runAutomatedChecks } from "../server/utils/identity-checks.js";

const dir = path.join(import.meta.dirname, "fixtures", "id-documents");
const card = (name) => fs.readFileSync(path.join(dir, "lebanon-style", name));
const truth = JSON.parse(fs.readFileSync(path.join(dir, "lebanon-style", "truth.json"), "utf8"));
const models = paddleAvailable();

after(closeDocumentReader);

test("Arabic right-to-left reordering keeps numbers, including Arabic-Indic digits, in their order", () => {
  assert.equal(reverseArabic("ةبرجت"), "تجربة");
  assert.equal(reverseArabic("١٩٩٥/٠٤/١٢ ةدالولا"), "الولادة ١٩٩٥/٠٤/١٢");
  assert.equal(reverseArabic("DL 4829"), "DL 4829");
});

test("tells the front of an ID card from its back by the labels each side carries", () => {
  assert.deepEqual(Object.values(sideScores("الشهرة تجربة الاسم وردة تاريخ الولادة")).map(Boolean), [true, false]);
  const back = sideScores("الجنس أنثى الوضع العائلي عزباء رقم السجل تاريخ الإصدار");
  assert.ok(back.back > back.front);
});

test("finds the issuing country in a header with one OCR slip, and never invents one", () => {
  assert.equal(countryIn("الجمهورية اللبنانية"), "LBN");
  assert.equal(countryIn("الجمهورية البنانية"), "LBN");
  assert.equal(countryIn("بطاقة هوية"), "");
});

test("extracts the reviewer-only details (parents, place of birth) without mixing them with the holder's name", () => {
  const extra = extraDetails(["سامي اسم الأب", "ليلى اختبار اسم الأم وشهرتها", "عزباء الوضع العائلي"]);
  assert.equal(extra.fatherName, "سامي");
  assert.equal(extra.motherName, "ليلى اختبار");
  assert.equal(extra.maritalStatus, "عزباء");
});

test("measures and corrects the tilt of a hand-held photo", async () => {
  assert.equal(await estimateSkew(card("front-photo.jpg")), -3.5);
  assert.equal(await estimateSkew(card("back-photo.jpg")), 2.5);
  assert.equal(await estimateSkew(card("front.png")), 0);
});

test("cross-validates the confirmed details against the original reading", () => {
  const extracted = { surname: "تجربة", givenNames: "وردة", documentNumber: "582190473016", dateOfBirth: "1995-04-12" };
  const confidence = { surname: 0.95, givenNames: 0.6, documentNumber: 0.92, dateOfBirth: 0.9 };
  const result = crossCheck(extracted, confidence, { surname: "تجربه", givenNames: "سارة", documentNumber: "999999999999", dateOfBirth: "1995-04-12", issueDate: "2018-03-15" });
  assert.equal(result.fields.surname.status, "same");
  assert.equal(result.fields.givenNames.status, "changed");
  assert.equal(result.fields.documentNumber.status, "changed");
  assert.equal(result.fields.dateOfBirth.status, "same");
  assert.equal(result.fields.issueDate.status, "typed");
  assert.deepEqual(result.strongChanges, ["documentNumber"], "only a confident reading that was changed is a strong signal");
});

test("a one-digit change to a date or a document number is a real change, not a typo", () => {
  const extracted = { surname: "TESTER", expiryDate: "2019-05-01", documentNumber: "X1234567" };
  const confidence = { surname: 0.98, expiryDate: 0.98, documentNumber: 0.98 };
  const result = crossCheck(extracted, confidence, { surname: "TESTERS", expiryDate: "2029-05-01", documentNumber: "X1234568" });
  assert.equal(result.fields.surname.status, "minor");
  assert.equal(result.fields.expiryDate.status, "changed");
  assert.equal(result.fields.documentNumber.status, "changed");
  assert.deepEqual(result.strongChanges.sort(), ["documentNumber", "expiryDate"]);
});

test("reports authenticity warning signs from the photo file, without claiming authenticity", async () => {
  const edited = await sharp(card("front.png")).jpeg().withExif({ IFD0: { Software: "Adobe Photoshop 25.0", Make: "SampleCam" } }).toBuffer();
  const signs = (await documentIndicators(edited)).signs.join(" ");
  assert.match(signs, /editing software/);
  const camera = await sharp(card("front.png")).jpeg().withExif({ IFD0: { Make: "SampleCam", Model: "X1" } }).toBuffer();
  const clean = await documentIndicators(camera);
  assert.equal(clean.camera, "SampleCam X1");
  assert.equal(clean.signs.length, 0);
  assert.match((await documentIndicators(card("front.png"))).signs.join(" "), /no camera information/);
});

test("reads every field of a synthetic Lebanese-style card, front and back", { skip: !models && "PaddleOCR models not installed" }, async () => {
  assert.equal(printedEngine(), "paddle");
  const result = await readDocument([card("front.png"), card("back.png")], "id_card");
  assert.equal(result.engine, "paddle");
  assert.deepEqual(result.sides, ["front", "back"]);
  for (const field of ["surname", "givenNames", "documentNumber", "dateOfBirth", "issueDate"]) {
    assert.equal(result.details[field], truth[field], field);
  }
  assert.equal(result.details.issuingCountry, "LBN");
  assert.equal(result.details.nationality, "LBN");
  assert.equal(result.extra.fatherName, truth.father, "the father's name is kept apart from the holder's names");
});

test("puts swapped sides back in order, and asks for the front when only the back was sent", { skip: !models && "PaddleOCR models not installed" }, async () => {
  const swapped = await readDocument([card("back-photo.jpg"), card("front-photo.jpg")], "id_card");
  assert.equal(swapped.swapped, true);
  assert.equal(swapped.details.surname, truth.surname);
  assert.equal(swapped.details.givenNames, truth.givenNames);
  assert.equal(swapped.details.dateOfBirth, truth.dateOfBirth);
  const backOnly = await readDocument(card("back-photo.jpg"), "id_card");
  assert.ok(backOnly.warnings.some((warning) => warning.includes("BACK")));
  assert.equal(backOnly.details.surname, "", "a back-side label is never taken as the surname");
});

test("never shows an impossible date as read", { skip: !models && "PaddleOCR models not installed" }, async () => {
  const result = await readDocument([card("front-photo.jpg"), card("back-photo.jpg")], "id_card");
  for (const field of ["dateOfBirth", "issueDate"]) {
    if (result.details[field]) assert.ok(result.details[field] <= new Date().toISOString().slice(0, 10), field);
  }
  if (result.details.issueDate) assert.ok(result.details.issueDate > result.details.dateOfBirth);
});

test("finds no face where there is none (the synthetic card has a grey portrait box)", { skip: !faceModelsAvailable() && "face models not installed" }, async () => {
  assert.equal((await detectFaces(card("front.png"))).length, 0);
});

test("never approves automatically: anti-spoofing is not available, so everything goes to a person", async () => {
  const saved = { ...config.identity };
  Object.assign(config.identity, { autoApprove: true, faceMatchValidated: true });
  try {
    const document = {
      user_id: 999999, document_type: "passport", surname: "TESTER", given_names: "SAMPLE ROSE", document_number: "X4K29Q817",
      number_fingerprint: null, issuing_country: "XXA", nationality: "XXA", date_of_birth: "1995-04-12", expiry_date: "2031-08-30",
      read_method: "machine_code", same_as_read: 1, check_digits_valid: 1, found_on_photo: null, liveness_steps: "straight,left,right,closer",
      ocr_details: JSON.stringify({ confidence: {}, missing: [], quality: [] }),
    };
    const outcome = await runAutomatedChecks({ first_name: "Sample", last_name: "Tester" }, document, {});
    assert.equal(outcome.status, "pending");
    assert.equal(outcome.checks.find((check) => check.id === "presentation_attack").result, "not_evaluated");
  } finally {
    Object.assign(config.identity, saved);
  }
});

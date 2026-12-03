import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import sharp from "sharp";
import { readDocument, closeDocumentReader } from "../server/utils/document-reader.js";
import { paddleAvailable, textAngle, recognizeLine, DIGIT_CHARS } from "../server/utils/ocr/paddle.js";
import { datesOfReading, decide, numberLengths } from "../server/utils/ocr/field-regions.js";
import { hardCard, HARD_CARD } from "../tools/synthetic-hard-card.js";

const dir = path.join(import.meta.dirname, "fixtures", "id-documents");
const models = paddleAvailable();
const needsModels = { skip: !models && "PaddleOCR models not installed" };

after(closeDocumentReader);

test("a digits-only reading becomes a date only when it is a real calendar date", () => {
  assert.deepEqual(datesOfReading({ text: "١٩٩٥/٠٤/١٢", digits: "19950412" }), ["1995-04-12"]);
  assert.deepEqual(datesOfReading({ text: "١٩٩٥٠٤١٢", digits: "19950412" }), ["1995-04-12"]);
  assert.deepEqual(datesOfReading({ text: "12041995", digits: "12041995" }), ["1995-04-12"]);
  assert.deepEqual(datesOfReading({ text: "19951332", digits: "19951332" }), []);
  assert.deepEqual(datesOfReading({ text: "1995041", digits: "1995041" }), []);
  assert.equal(datesOfReading({ text: "05/04/1990", digits: "05041990" }).length, 2);
});

test("a value is taken only when the readings agree, and is never assembled from pieces", () => {
  const many = (value, n, confidence = 0.95) => Array.from({ length: n }, () => ({ value, confidence }));
  const clear = decide([...many("582190473016", 20), ...many("582190478016", 2)], 40);
  assert.equal(clear.value, "582190473016");
  assert.equal(clear.sure, true);
  assert.equal(decide(many("582190473016", 3), 96), null);
  const split = decide([...many("582190473016", 9), ...many("582190478016", 8)], 60);
  assert.equal(split.sure, false);
  const pieces = decide([...many("111122", 4), ...many("221111", 4), ...many("121212", 3)], 20);
  assert.equal(pieces.sure, false);
  assert.ok(["111122", "221111", "121212"].includes(pieces.value));
});

test("the card number format is known for Lebanese ID cards only", () => {
  assert.deepEqual(numberLengths("LBN", "id_card"), [12]);
  assert.equal(numberLengths("LBN", "passport"), null);
  assert.equal(numberLengths("FRA", "id_card"), null);
});

test("digits-only decoding gives a line of letters a low confidence instead of digits", needsModels, async () => {
  const svg = (text) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="420" height="70"><rect width="420" height="70" fill="#fff"/>` +
    `<text x="400" y="48" text-anchor="end" font-family="Arial" font-size="38">${text}</text></svg>`);
  const letters = await recognizeLine(await sharp(svg("الجمهورية اللبنانية")).png().toBuffer(), "ar", DIGIT_CHARS);
  const kept = letters.chars.filter((c) => c.p >= 0.3);
  assert.ok(kept.length <= 2, "a few forced characters at most");
  const digits = await recognizeLine(await sharp(svg("٥٨٢١٩٠٤٧٣٠١٦")).png().toBuffer(), "ar", DIGIT_CHARS);
  assert.equal(digits.text, "٥٨٢١٩٠٤٧٣٠١٦");
  assert.ok(digits.confidence > 0.6);
});

test("measures the tilt from the detected text lines, not from the background", needsModels, async () => {
  const photo = fs.readFileSync(path.join(dir, "lebanon-style", "front-photo.jpg"));
  const measured = await textAngle(await sharp(photo).rotate().png().toBuffer());
  assert.ok(Math.abs(measured.angle - 3.5) <= 1, `measured ${measured.angle}`);
  const straight = await textAngle(await sharp(path.join(dir, "passport-valid.png")).png().toBuffer());
  assert.ok(Math.abs(straight.angle) <= 0.5);
  const card = await textAngle(await sharp(await hardCard()).png().toBuffer());
  assert.ok(Math.abs(card.angle) <= 0.7, `measured ${card.angle}`);
});

test("reads an unlabelled number and a date printed against its label, with field statuses", needsModels, async () => {
  const result = await readDocument(await hardCard(), "id_card");
  assert.equal(result.status, "typed");
  assert.equal(result.details.documentNumber, HARD_CARD.documentNumber);
  assert.equal(result.details.dateOfBirth, HARD_CARD.dateOfBirth);
  assert.equal(result.details.surname, HARD_CARD.surname);
  assert.equal(result.details.givenNames, HARD_CARD.givenNames);
  assert.equal(result.details.issuingCountry, "LBN");
  assert.equal(result.fieldStatus.issuingCountry.status, "extracted");
  assert.equal(result.fieldStatus.nationality.status, "derived");
  assert.equal(result.details.expiryDate, "");
  assert.equal(result.fieldStatus.expiryDate.status, "not_found");
  assert.equal(result.fieldStatus.issueDate.status, "on_other_side");
  assert.equal(result.sources.documentNumber, "region");
  assert.ok(!result.quality[0].problems.includes("blurry"));
  const diagnostics = JSON.stringify(result.diagnostics);
  assert.ok(result.diagnostics.regionPass.attempts.length > 0);
  for (const secret of [HARD_CARD.documentNumber, HARD_CARD.dateOfBirth, HARD_CARD.surname, HARD_CARD.givenNames]) {
    assert.ok(!diagnostics.includes(secret), "diagnostics must not contain personal values");
  }
});

test("a number printed with a digit missing is left empty, never completed", needsModels, async () => {
  const result = await readDocument(await hardCard({ number: HARD_CARD.documentNumber.slice(0, 11) }), "id_card");
  assert.equal(result.details.documentNumber, "");
  assert.equal(result.fieldStatus.documentNumber.status, "unreadable");
  assert.ok(result.missing.includes("documentNumber"));
});

test("a tilted photo of the hard card is straightened and still read", needsModels, async () => {
  const result = await readDocument(await hardCard({ tilt: 2.5 }), "id_card");
  assert.equal(result.details.documentNumber, HARD_CARD.documentNumber);
  assert.equal(result.details.dateOfBirth, HARD_CARD.dateOfBirth);
  assert.ok(Math.abs(result.diagnostics.photos[0].turnedBy + 2.5) <= 1);
});

test("the blur warning stays for a photo whose text is really blurred", needsModels, async () => {
  const result = await readDocument(fs.readFileSync(path.join(dir, "passport-blurry.png")), "passport");
  assert.ok(result.quality[0].problems.includes("blurry"));
  const blurred = await sharp(await hardCard()).blur(3).jpeg().toBuffer();
  const soft = await readDocument(blurred, "id_card");
  assert.ok((soft.quality || [])[0].problems.includes("blurry"));
});

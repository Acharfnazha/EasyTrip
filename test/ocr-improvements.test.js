import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import sharp from "sharp";
import { readDocument, closeDocumentReader, expectedFields } from "../server/utils/document-reader.js";
import { measureQuality } from "../server/utils/ocr/image-prep.js";
import { readDigits } from "../server/utils/ocr/digits.js";
import { labelKinds, plain } from "../server/utils/printed-text.js";

const fixtures = path.join(import.meta.dirname, "fixtures", "id-documents");
const file = (name) => fs.readFileSync(path.join(fixtures, name));

after(closeDocumentReader);

test("reads every printed detail of an Arabic-only ID card, including Arabic-Indic digits", async () => {
  const result = await readDocument(file("id-card-arabic.png"), "id_card");
  assert.equal(result.status, "typed");
  assert.equal(result.details.surname, "تجربة");
  assert.equal(result.details.givenNames, "وردة");
  assert.equal(result.details.documentNumber, "582190473");
  assert.equal(result.details.dateOfBirth, "1995-04-12");
  assert.equal(result.sources.documentNumber, "digits");
  assert.ok(result.confidence.documentNumber >= 0.8);
  assert.deepEqual(result.missing.sort(), ["expiryDate", "issuingCountry", "nationality"]);
  assert.ok(result.warnings.some((warning) => warning.includes("No expiry date")));
  assert.ok(result.tokens.includes("582190473"));
  assert.ok(result.tokens.includes("D1995-04-12"));
});

test("classifies Arabic-Indic digits and tells them from Western digits", async () => {
  const { data, info } = await sharp(file("id-card-arabic.png"))
    .extract({ left: 650, top: 425, width: 190, height: 50 }).resize({ height: 110 }).grayscale().normalize()
    .raw().toBuffer({ resolveWithObject: true });
  const reading = readDigits(data, info.width, info.height, "any");
  assert.equal(reading.digits, "582190473");
  assert.equal(reading.script, "arabic");
  assert.ok(reading.confidence >= 0.85);
  const western = readDigits(data, info.width, info.height, "western");
  assert.ok(western.confidence < reading.confidence, "Arabic-Indic glyphs match the Arabic templates best");
});

test("finds Arabic labels that the OCR joined or shortened", () => {
  assert.deepEqual(labelKinds(plain("تاريخالولادة")), ["birth"]);
  assert.deepEqual(labelKinds(plain("رقمالبطاقة")), ["number"]);
  assert.deepEqual(labelKinds(plain("لاسم")), ["givenNames"]);
  assert.ok(labelKinds(plain("محلالولادة")).includes("other"), "place of birth is not the date");
  assert.deepEqual(labelKinds(plain("قاسم")), [], "a name ending in اسم is not a label");
});

test("measures photo quality: a blurry photo is flagged, a sharp one is not", async () => {
  const blurry = await measureQuality(file("passport-blurry.png"));
  assert.ok(blurry.problems.includes("blurry"));
  const sharpPhoto = await measureQuality(file("passport-valid.png"));
  assert.deepEqual(sharpPhoto.problems, []);
  const dark = await measureQuality(await sharp(file("passport-valid.png")).linear(0.2, 0).png().toBuffer());
  assert.ok(dark.problems.includes("too-dark"));
  const small = await measureQuality(await sharp(file("passport-valid.png")).resize({ width: 300 }).png().toBuffer());
  assert.ok(small.problems.includes("low-resolution"));
});

test("turns a sideways photo upright and still reads the passport", async () => {
  const sideways = await sharp(file("passport-valid.png")).rotate(90).png().toBuffer();
  const result = await readDocument(sideways, "passport");
  assert.equal(result.status, "read");
  assert.equal(result.details.documentNumber, "X4K29Q817");
  assert.equal(result.rotated, 270);
});

test("combines the front and the back of an ID card: the MRZ on the back, the printed text on the front", async () => {
  const result = await readDocument([file("id-card-front-no-code.png"), file("id-card-td1.png")], "id_card");
  assert.equal(result.status, "read");
  assert.equal(result.details.documentNumber, "C58219047");
  for (const field of expectedFields("id_card")) assert.ok(result.details[field], field);
  assert.equal(result.missing.length, 0);
  assert.equal(result.quality.length, 2);
});

test("gives every MRZ detail a source and a high confidence when its check digit is right", async () => {
  const good = await readDocument(file("passport-valid.png"), "passport");
  assert.equal(good.sources.documentNumber, "mrz");
  assert.ok(good.confidence.documentNumber >= 0.95);
  const bad = await readDocument(file("passport-bad-check-digit.png"), "passport");
  assert.ok(bad.confidence.dateOfBirth < 0.9, "a failed check digit lowers that field's confidence");
});

test("a driving licence has no nationality field to fill", () => {
  assert.deepEqual(expectedFields("driving_licence"), ["surname", "givenNames", "documentNumber", "issuingCountry", "dateOfBirth", "expiryDate"]);
});

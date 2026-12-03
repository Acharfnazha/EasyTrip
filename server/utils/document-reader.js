import fs from "fs";
import os from "os";
import path from "path";
import { createWorker } from "tesseract.js";
import { parse, states } from "mrz";
import rootDir from "./path.js";
import { guessDetails, labelCount, printedLines, textTokens, lineKinds, datesIn, westernDigits, sideScores, extraDetails } from "./printed-text.js";
import { paddleAvailable, readText as paddleReadText, textAngle, MODEL_DIR } from "./ocr/paddle.js";

const ENGINE = (process.env.OCR_ENGINE || "auto").trim().toLowerCase();
export function printedEngine() {
  if (ENGINE === "tesseract") return "tesseract";
  return paddleAvailable() ? "paddle" : "tesseract";
}
import sharp from "sharp";
import { measureQuality, upright, forOcr, cropGray, cropPng, estimateSkew, textSharpness, QUALITY_LIMITS } from "./ocr/image-prep.js";
import { readFieldRegions, numberLengths } from "./ocr/field-regions.js";
import { readDigits } from "./ocr/digits.js";

const MODELS = path.join(rootDir, "node_modules", "@tesseract.js-data");
const MRZ_CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<";

const READINGS = {
  code: { languages: "eng", settings: { tessedit_char_whitelist: MRZ_CHARACTERS, tessedit_pageseg_mode: "6" } },
  text: { languages: "ara+eng", settings: { tessedit_pageseg_mode: "3" } },
  words: { languages: "ara+eng", settings: { tessedit_pageseg_mode: "11", preserve_interword_spaces: "1" } },
  arabicLine: { languages: "ara", settings: { tessedit_pageseg_mode: "7" } },
};

const MIN_WORDS = 4;
const MIN_LABELS = 2;

const CONFIDENCE = { mrzValid: 0.98, mrzInvalid: 0.6, mrzName: 0.95, mrzNameUnconfirmed: 0.7, label: 0.8, inferred: 0.55 };

// node_modules is read-only on Vercel, so the copy goes to the temporary folder there.
let cacheFolder = null;
function ocrCacheFolder() {
  if (!cacheFolder) {
    const folder = path.join(rootDir, "node_modules", ".cache", "easytrip-ocr");
    try {
      fs.mkdirSync(folder, { recursive: true });
      fs.accessSync(folder, fs.constants.W_OK);
      cacheFolder = folder;
    } catch {
      cacheFolder = path.join(os.tmpdir(), "easytrip-ocr");
      fs.mkdirSync(cacheFolder, { recursive: true });
    }
  }
  return cacheFolder;
}

function modelFolder(languages) {
  const folder = ocrCacheFolder();
  for (const language of languages.split("+")) {
    const file = `${language}.traineddata.gz`;
    const from = path.join(MODELS, language, "4.0.0_best_int", file);
    const to = path.join(folder, file);
    if (!fs.existsSync(to) || fs.statSync(to).size !== fs.statSync(from).size) fs.copyFileSync(from, to);
  }
  return folder;
}

const workers = {};

function getWorker(kind) {
  if (!workers[kind]) {
    const { languages, settings } = READINGS[kind];
    workers[kind] = Promise.resolve()
      .then(() => createWorker(languages, 1, { langPath: modelFolder(languages), cacheMethod: "none", gzip: true }))
      .then(async (worker) => {
        await worker.setParameters(settings);
        return worker;
      })
      .catch((error) => {
        delete workers[kind];
        throw error;
      });
  }
  return workers[kind];
}

async function recognise(kind, image, output) {
  const worker = await getWorker(kind);
  const { data } = await worker.recognize(image, {}, output);
  return data;
}

export async function closeDocumentReader() {
  const started = Object.values(workers);
  for (const kind of Object.keys(workers)) delete workers[kind];
  for (const workerPromise of started) {
    const worker = await workerPromise.catch(() => null);
    if (worker) await worker.terminate();
  }
}

function clean(text) {
  return text.toUpperCase().replace(/[^A-Z0-9<]/g, "");
}

function repairEnd(text, headLength, length) {
  const head = text.slice(0, headLength);
  let rest = text.slice(headLength);
  const filler = rest.match(/<[<KLC]*$/);
  if (filler && filler[0].length >= 3) rest = rest.slice(0, filler.index);
  if (head.length < headLength || rest.length > length - headLength) return null;
  return head + rest.padEnd(length - headLength, "<");
}

function repairMiddle(text, fixedLength, optionalLength, tailLength) {
  if (text.length < fixedLength + tailLength) return null;
  const fixed = text.slice(0, fixedLength);
  const tail = text.slice(text.length - tailLength);
  const optionalText = text.slice(fixedLength, text.length - tailLength);
  const filler = optionalText.match(/<[<KLC]*$/);
  const content = filler ? optionalText.slice(0, filler.index) : optionalText;
  const optional = content.length <= optionalLength ? content.padEnd(optionalLength, "<") : content.slice(0, optionalLength);
  return fixed + optional + tail;
}

const REPAIRS = {
  TD3: (a, b) => [repairEnd(a, 5, 44), repairMiddle(b, 28, 14, 2)],
  TD2: (a, b) => [repairEnd(a, 5, 36), repairMiddle(b, 28, 7, 1)],
  TD1: (a, b, c) => [repairMiddle(a, 15, 15, 0), repairMiddle(b, 18, 11, 1), repairEnd(c, 0, 30)],
};

const POSITIONS = {
  TD3: { number: [1, 0, 9], nationality: [1, 10, 13], birth: [1, 13, 19], expiry: [1, 21, 27], names: [0, 5, 44] },
  TD2: { number: [1, 0, 9], nationality: [1, 10, 13], birth: [1, 13, 19], expiry: [1, 21, 27], names: [0, 5, 36] },
  TD1: { number: [0, 5, 14], nationality: [1, 15, 18], birth: [1, 0, 6], expiry: [1, 8, 14], names: [2, 0, 30] },
};

function findMachineReadableZone(ocrLines) {
  const lines = ocrLines.map((line) => clean(line.text)).filter((text) => text.length >= 26);
  const between = (text, min, max) => text.length >= min && text.length <= max;
  const repaired = (type, found) => {
    const zoneLines = REPAIRS[type](...found);
    return zoneLines.every(Boolean) ? { type, lines: zoneLines } : null;
  };
  for (let i = lines.length - 3; i >= 0; i--) {
    const [a, b, c] = lines.slice(i, i + 3);
    if (/^[IAC]/.test(a) && a.includes("<") && /^\d{6}/.test(b) && c.includes("<") &&
        between(a, 26, 52) && between(b, 26, 44) && between(c, 26, 52)) {
      const zone = repaired("TD1", [a, b, c]);
      if (zone) return zone;
    }
  }
  for (let i = lines.length - 2; i >= 0; i--) {
    const [a, b] = lines.slice(i, i + 2);
    if (!/^[PIACV]/.test(a) || !a.includes("<") || a.length < 30) continue;
    const type = between(b, 41, 52) ? "TD3" : between(b, 33, 40) ? "TD2" : null;
    const zone = type && repaired(type, [a, b]);
    if (zone) return zone;
  }
  return null;
}

function lettersOnly(code) {
  const lookalikes = { 0: "O", 1: "I", 2: "Z", 5: "S", 8: "B" };
  return code.replace(/[01258]/g, (digit) => lookalikes[digit]).replace(/</g, "");
}

function countryCode(code) {
  const letters = lettersOnly(code);
  return letters === "D" ? "DEU" : letters;
}

function fixShiftedFirstLine(line, nationality) {
  const known = (code) => code === nationality || Boolean(states[code]);
  if (/^[A-Z]<[KLC]/.test(line) && !known(line.slice(2, 5)) && known(line.slice(3, 6))) {
    return line.slice(0, 2) + line.slice(3) + "<";
  }
  return line;
}

function toIsoDate(yymmdd, kind) {
  if (!/^\d{6}$/.test(yymmdd || "")) return "";
  const yy = Number(yymmdd.slice(0, 2));
  const thisYear = new Date().getFullYear() % 100;
  const year = kind === "birth" && yy > thisYear ? 1900 + yy : 2000 + yy;
  const iso = `${year}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`;
  const check = new Date(iso + "T00:00:00Z");
  return Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== iso ? "" : iso;
}

const CHECK_DIGIT_LABELS = {
  documentNumberCheckDigit: "document number",
  birthDateCheckDigit: "date of birth",
  expirationDateCheckDigit: "expiry date",
  personalNumberCheckDigit: "personal number",
  compositeCheckDigit: "whole code",
};
const CHECK_DIGIT_FIELDS = {
  documentNumberCheckDigit: "documentNumber", birthDateCheckDigit: "dateOfBirth", expirationDateCheckDigit: "expiryDate",
};

function todayIso() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

async function readCode(image) {
  const data = await recognise("code", image, { blocks: true, text: false });
  const ocrLines = (data.blocks || []).flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines));
  const zone = findMachineReadableZone(ocrLines);
  if (!zone) return { status: "no-code" };

  const kind = zone.lines[0][0];
  if (kind === "V") return { status: "unsupported", what: "a visa" };
  const documentType = zone.type === "TD3" ? (kind === "P" ? "passport" : "") : "IAC".includes(kind) ? "id_card" : "";
  if (!documentType) return { status: "unsupported", what: "a travel document that is not a passport or an ID card" };

  const nationalityAt = POSITIONS[zone.type].nationality;
  zone.lines[0] = fixShiftedFirstLine(zone.lines[0], lettersOnly(zone.lines[nationalityAt[0]].slice(nationalityAt[1], nationalityAt[2])));

  let result;
  try {
    result = parse(zone.lines, { autocorrect: true });
  } catch (error) {
    return { status: "no-code" };
  }

  const positions = result.format === zone.type ? POSITIONS[zone.type] : null;
  const raw = (name) => (positions ? zone.lines[positions[name][0]].slice(positions[name][1], positions[name][2]) : "");
  const fields = result.fields;
  const failed = result.details.filter((detail) => CHECK_DIGIT_LABELS[detail.field] && !detail.valid);
  const failedDigits = failed.map((detail) => CHECK_DIGIT_LABELS[detail.field]);
  const failedFields = new Set(failed.map((detail) => CHECK_DIGIT_FIELDS[detail.field]).filter(Boolean));

  const details = {
    surname: fields.lastName || "",
    givenNames: fields.firstName || "",
    documentNumber: (result.documentNumber || fields.documentNumber || raw("number")).replace(/</g, ""),
    issuingCountry: countryCode(zone.lines[0].slice(2, 5)),
    nationality: positions ? countryCode(raw("nationality")) : countryCode(fields.nationality || ""),
    dateOfBirth: toIsoDate(fields.birthDate || raw("birth"), "birth"),
    expiryDate: toIsoDate(fields.expirationDate || raw("expiry"), "expiry"),
    issueDate: "",
  };
  const countryCodes = [details.issuingCountry, details.nationality].filter(Boolean);

  return {
    status: "read",
    documentType,
    details,
    failedFields,
    checks: {
      codeFormat: zone.type,
      checkDigitsValid: failedDigits.length === 0,
      failedCheckDigits: failedDigits,
      countryCodesRecognised: countryCodes.every((code) => Boolean(states[code])),
      expired: details.expiryDate !== "" && details.expiryDate < todayIso(),
    },
    nameField: raw("names"),
  };
}

async function readCodeOf(photo) {
  const first = await readCode(photo.upright);
  if (first.status !== "no-code") return first;
  return readCode(photo.ocr.buffer);
}

function rowsFromWords(words) {
  const usable = words
    .filter((word) => word.text && word.text.trim() && word.bbox)
    .map((word) => ({
      text: word.text.trim(), confidence: word.confidence,
      x0: word.bbox.x0, x1: word.bbox.x1, y0: word.bbox.y0, y1: word.bbox.y1,
      cy: (word.bbox.y0 + word.bbox.y1) / 2, h: word.bbox.y1 - word.bbox.y0,
    }))
    .sort((a, b) => a.cy - b.cy);
  const rows = [];
  for (const word of usable) {
    const row = rows.find((candidate) => Math.abs(candidate.cy - word.cy) < Math.min(candidate.h, word.h) * 0.6);
    if (row) {
      row.words.push(word);
      row.cy = (row.cy * (row.words.length - 1) + word.cy) / row.words.length;
      row.h = Math.max(row.h, word.h);
    } else {
      rows.push({ cy: word.cy, h: word.h, words: [word] });
    }
  }
  for (const row of rows) {
    row.words.sort((a, b) => a.x0 - b.x0);
    row.text = row.words.map((word) => word.text).join(" ");
    row.kinds = lineKinds(row.text);
  }
  return rows.sort((a, b) => a.cy - b.cy);
}

async function readPrintedText(photo) {
  return printedEngine() === "paddle" ? readPaddleText(photo) : readTesseractText(photo);
}

async function readPaddleText(photo) {
  const { lines: found } = await paddleReadText(photo.upright);
  const scale = photo.ocr.scale;
  const words = found.map((line) => ({
    text: line.text,
    confidence: line.confidence * 100,
    bbox: { x0: line.x0 * scale, y0: line.y0 * scale, x1: line.x1 * scale, y1: line.y1 * scale },
  }));
  const heights = words.map((word) => word.bbox.y1 - word.bbox.y0).sort((a, b) => a - b);
  const typical = heights.length ? heights[Math.floor(heights.length / 2)] : 0;
  const rows = rowsFromWords(words.filter((word) => word.bbox.y1 - word.bbox.y0 <= typical * 2.2));
  const pageText = found.filter((line) => !line.alternate).map((line) => line.text).join("\n");
  const rowsText = rows.map((row) => row.text).join("\n");
  const text = [pageText, rowsText].join("\n");
  const lines = printedLines(text);
  const confidence = found.length ? Math.round((found.reduce((sum, line) => sum + line.confidence, 0) / found.length) * 100) : 0;
  return {
    engine: "paddle",
    paddleLines: found,
    guessText: rowsText,
    text,
    pageText,
    rowsText,
    rows,
    lines,
    confidence,
    wordCount: lines.flatMap((line) => line.split(" ")).filter((word) => word.length >= 2).length,
    hasCodeLines: found.some((line) => /<.*</.test(line.text) && line.text.replace(/\s/g, "").length >= 26),
  };
}

async function readTesseractText(photo) {
  const original = await recognise("text", photo.upright, { text: true });
  const page = await recognise("text", photo.ocr.buffer, { text: true });
  const sparse = await recognise("words", photo.ocr.buffer, { blocks: true, text: true });
  const words = (sparse.blocks || []).flatMap((block) => block.paragraphs.flatMap((paragraph) =>
    paragraph.lines.flatMap((line) => line.words)));
  const rows = rowsFromWords(words);
  const text = [original.text || "", page.text || "", rows.map((row) => row.text).join("\n")].join("\n");
  const lines = printedLines(text);
  return {
    engine: "tesseract",
    text,
    pageText: [page.text || "", original.text || ""].join("\n"),
    rowsText: rows.map((row) => row.text).join("\n"),
    rows,
    lines,
    confidence: Math.round(((page.confidence || 0) + (sparse.confidence || 0)) / 2),
    wordCount: lines.flatMap((line) => line.split(" ")).filter((word) => word.length >= 2).length,
    hasCodeLines: (page.text || "").split("\n").some((line) => /[<«].*[<«]/.test(line) && line.replace(/\s/g, "").length >= 26),
  };
}

const ARABIC_DIGIT = /[٠-٩۰-۹]/;
const ARABIC_LETTER = /[؀-ۿ]/;

function valueBox(row, imageWidth) {
  const words = row.words;
  const isLabel = words.map((word) => lineKinds(word.text).size > 0);
  if (!isLabel.some(Boolean)) return null;
  const gap = row.h * 1.6;
  let grew = true;
  while (grew) {
    grew = false;
    words.forEach((word, i) => {
      if (isLabel[i] || /[\d٠-٩۰-۹]/.test(word.text)) return;
      const near = words.some((other, j) => isLabel[j] && (Math.abs(other.x0 - word.x1) < gap || Math.abs(word.x0 - other.x1) < gap));
      if (near) { isLabel[i] = true; grew = true; }
    });
  }
  const label = words.filter((_, i) => isLabel[i]);
  const others = words.filter((_, i) => !isLabel[i]);
  const labelX0 = Math.min(...label.map((w) => w.x0));
  const labelX1 = Math.max(...label.map((w) => w.x1));
  const arabic = label.some((word) => ARABIC_LETTER.test(word.text));
  const pad = row.h * 0.35;
  const y0 = row.cy - row.h * 0.8;
  const y1 = row.cy + row.h * 0.8;
  const side = others.filter((word) => (arabic ? word.x1 <= labelX0 : word.x0 >= labelX1));
  if (side.length > 0) {
    const x0 = Math.min(...side.map((w) => w.x0)) - pad;
    const x1 = Math.max(...side.map((w) => w.x1)) + pad;
    return arabic ? { x0, x1: Math.min(x1, labelX0 - 2), y0, y1 } : { x0: Math.max(x0, labelX1 + 2), x1, y0, y1 };
  }
  return arabic ? { x0: Math.max(0, labelX0 - imageWidth * 0.45), x1: labelX0 - pad, y0, y1 }
    : { x0: labelX1 + pad, x1: Math.min(imageWidth, labelX1 + imageWidth * 0.45), y0, y1 };
}

async function rereadDigits(photo, rows) {
  const wanted = [
    ["dateOfBirth", (kinds) => kinds.has("birth") && !kinds.has("other")],
    ["expiryDate", (kinds) => kinds.has("expiry") && !kinds.has("issued")],
    ["issueDate", (kinds) => kinds.has("issued") && !kinds.has("expiry") && !kinds.has("birth")],
    ["documentNumber", (kinds) => kinds.has("number") && !kinds.has("birth") && !kinds.has("expiry") && !kinds.has("issued")],
  ];
  const results = {};
  for (const [field, matches] of wanted) {
    const row = rows.find((candidate) => matches(candidate.kinds));
    if (!row) continue;
    const box = valueBox(row, photo.ocr.width);
    if (!box || box.x1 - box.x0 < 8) continue;
    const crop = await cropGray(photo.ocr.buffer, box);
    if (!crop) continue;
    const reading = readDigits(crop.pixels, crop.width, crop.height, "any");
    if (!reading || reading.confidence < 0.8) continue;
    const arabicRow = ARABIC_DIGIT.test(row.text) || reading.script === "arabic";
    if (field === "documentNumber") {
      if (reading.digits.length >= 5 && reading.digits.length <= 20) {
        results[field] = { value: reading.digits, confidence: reading.confidence, arabic: arabicRow };
      }
    } else {
      const date = datesIn(reading.text)[0];
      if (date) results[field] = { value: date, confidence: reading.confidence, arabic: arabicRow, text: reading.text };
    }
  }
  return results;
}

async function rereadArabicNames(photo, rows) {
  const wanted = [
    ["surname", (kinds) => kinds.has("surname") && !kinds.has("other")],
    ["givenNames", (kinds) => (kinds.has("givenNames") || (kinds.has("name") && !kinds.has("surname"))) && !kinds.has("other") && !kinds.has("birth")],
  ];
  const results = {};
  for (const [field, matches] of wanted) {
    const row = rows.find((candidate) => matches(candidate.kinds) && ARABIC_LETTER.test(candidate.text));
    if (!row) continue;
    const box = valueBox(row, photo.ocr.width);
    if (!box || box.x1 - box.x0 < 8) continue;
    const crop = await cropPng(photo.ocr.buffer, box);
    if (!crop) continue;
    const data = await recognise("arabicLine", crop, { text: true });
    const value = (data.text || "").replace(/[^\p{L}\p{M} '-]/gu, " ").replace(/\s+/g, " ").trim();
    if (value && ARABIC_LETTER.test(value) && data.confidence >= 80 && value.length <= 50) {
      results[field] = { value, confidence: Math.round(data.confidence) / 100 };
    }
  }
  return results;
}

function guessPerSide(printed, sides, documentType) {
  const order = printed.map((one, index) => index).sort((a, b) => (sides[a] === "back") - (sides[b] === "back"));
  let merged = null;
  for (const index of order) {
    const one = printed[index];
    const guess = guessDetails(one.guessText !== undefined ? one.guessText : one.rowsText + "\n" + one.pageText, documentType);
    if (!merged) {
      merged = guess;
      continue;
    }
    for (const field of Object.keys(guess)) {
      if (!merged[field] && guess[field] && guess.found[field]) {
        merged[field] = guess[field];
        merged.found[field] = guess.found[field];
      }
    }
    if (guess.hasExpiryLabel) Object.defineProperty(merged, "hasExpiryLabel", { value: true, enumerable: false });
  }
  return merged || guessDetails("", documentType);
}

function confirmWord(word, printedWords) {
  const trimmed = [word, word.replace(/^[KLC]/, ""), word.replace(/[KLC]$/, ""), word.replace(/^[KLC]|[KLC]$/g, "")];
  const kept = trimmed.find((option) => option && printedWords.has(option));
  if (kept) return [kept];
  for (const option of trimmed) {
    for (let i = 1; i < option.length - 1; i++) {
      const [before, after] = [option.slice(0, i), option.slice(i + 1)];
      if ("KLC".includes(option[i]) && printedWords.has(before) && printedWords.has(after)) return [before, after];
    }
  }
  return null;
}

function namesFromPrintedText(nameField, lines) {
  const printedWords = new Set(lines.flatMap((line) => line.split(" ")));
  const printed = (phrase) => lines.some((line) => ` ${line} `.includes(` ${phrase} `));
  const words = [];
  for (const codeWord of nameField.split(/<+/)) {
    const word = lettersOnly(codeWord);
    if (!word || /^[KLC]{1,2}$/.test(word)) continue;
    const confirmed = confirmWord(word, printedWords);
    if (!confirmed) return null;
    words.push(...confirmed);
  }
  for (let split = 1; split <= words.length; split++) {
    const surname = words.slice(0, split).join(" ");
    const givenNames = words.slice(split).join(" ");
    if (printed(surname) && (!givenNames || printed(givenNames))) return { surname, givenNames };
  }
  return null;
}

const FIELDS = ["surname", "givenNames", "documentNumber", "issuingCountry", "nationality", "dateOfBirth", "expiryDate"];

export function expectedFields(documentType) {
  return FIELDS.filter((field) => !(documentType === "driving_licence" && field === "nationality"));
}

const MIN_SKEW = 0.7;
async function measureTilt(image) {
  if (printedEngine() === "paddle") {
    const measured = await textAngle(image);
    return measured.spread !== null && measured.spread <= 1.5 ? measured.angle : 0;
  }
  return -(await estimateSkew(image));
}
async function preparePhoto(buffer, angle = 0) {
  let uprightBuffer = await upright(buffer, angle);
  let skew = 0;
  const tilt = await measureTilt(uprightBuffer).catch(() => 0);
  if (Math.abs(tilt) >= MIN_SKEW) {
    const turned = await sharp(uprightBuffer).rotate(-tilt, { background: "#ffffff" }).png().toBuffer();
    const residual = await measureTilt(turned).catch(() => tilt);
    if (Math.abs(residual) < Math.abs(tilt) / 2) {
      uprightBuffer = turned;
      skew = -tilt;
    }
  }
  return { upright: uprightBuffer, ocr: await forOcr(uprightBuffer), skew, tilt };
}

const QUALITY_WARNINGS = {
  "low-resolution": "The photo's resolution is low. Move closer, so the document fills the picture.",
  blurry: "The photo looks blurry. Hold the phone steady and tap the document to focus.",
  "too-dark": "The photo is too dark. Take it in better light.",
  overexposed: "The photo is too bright. Avoid direct light on the document.",
  glare: "There is glare on the document. Tilt it slightly or move away from the light.",
};

export async function readDocument(images, documentType) {
  const buffers = (Array.isArray(images) ? images : [images]).filter(Boolean);
  const quality = await Promise.all(buffers.map((buffer) => measureQuality(buffer).catch(() => null)));
  let photos;
  try {
    photos = await Promise.all(buffers.map((buffer) => preparePhoto(buffer)));
  } catch {
    return { status: "no-text", quality };
  }

  let code = { status: "no-code" };
  for (const [index, photo] of photos.entries()) {
    const reading = await readCodeOf(photo);
    if (reading.status !== "no-code") { code = { ...reading, photoIndex: index }; break; }
  }

  let printed = await Promise.all(photos.map(readPrintedText));
  await calibrateQuality(quality, photos, printed);
  const readable = (list) => list.some((one) => one.wordCount >= MIN_WORDS &&
    (textTokens(one.text).some((token) => token.startsWith("D") && token.includes("-")) || labelCount(one.lines.join("\n")) >= MIN_LABELS));

  let rotated = 0;
  const allBlurry = quality.every((measured) => measured && measured.problems.includes("blurry"));
  if (code.status === "no-code" && (documentType === "passport" || !readable(printed)) && !allBlurry) {
    for (const angle of [90, 270, 180]) {
      const turned = await Promise.all(buffers.map((buffer) => preparePhoto(buffer, angle)));
      let turnedCode = { status: "no-code" };
      for (const photo of turned) {
        const reading = await readCodeOf(photo);
        if (reading.status !== "no-code") { turnedCode = reading; break; }
      }
      const turnedPrinted = await Promise.all(turned.map(readPrintedText));
      if (turnedCode.status !== "no-code" || readable(turnedPrinted)) {
        photos = turned;
        printed = turnedPrinted;
        code = turnedCode;
        rotated = angle;
        break;
      }
    }
  }

  if (documentType === "driving_licence") {
    if (code.status !== "no-code") return { status: "has-code" };
  } else {
    if (code.status === "unsupported") return code;
    if (code.status === "read" && code.documentType !== documentType) return { status: "wrong-type", documentType: code.documentType };
    if (code.status === "no-code" && documentType === "passport") return { status: "no-code", quality };
  }

  const warnings = [];

  const sides = printed.map((one, index) => {
    const scores = sideScores(one.text);
    const mrzHere = code.status === "read" && code.photoIndex === index && code.documentType === "id_card";
    return mrzHere || scores.back > scores.front ? "back" : scores.front > 0 ? "front" : "unknown";
  });
  let swapped = false;
  if (documentType === "id_card" && photos.length === 2 && sides[0] === "back" && sides[1] === "front") {
    photos = [photos[1], photos[0]];
    printed = [printed[1], printed[0]];
    quality.reverse();
    sides.reverse();
    if (code.photoIndex !== undefined) code.photoIndex = 1 - code.photoIndex;
    swapped = true;
    warnings.push("The front and the back were sent the other way round; they were swapped automatically.");
  }
  if (documentType === "id_card" && photos.length === 1 && sides[0] === "back" && code.status !== "read") {
    warnings.push("This photo looks like the BACK of the card. Add a photo of the front (with your names and date of birth).");
  }
  if (documentType === "id_card" && photos.length === 2 && sides[0] === sides[1] && sides[0] !== "unknown") {
    warnings.push(`Both photos look like the ${sides[0]} of the card. Send one photo of each side.`);
  }

  const allText = printed.map((one) => one.text).join("\n");
  const allLines = printed.flatMap((one) => one.lines);
  for (const [index, measured] of quality.entries()) {
    for (const problem of (measured && measured.problems) || []) {
      warnings.push((buffers.length > 1 ? (index === 0 ? "Front: " : "Back: ") : "") + QUALITY_WARNINGS[problem]);
    }
  }
  if (rotated) warnings.push("The photo was sideways or upside down; it was turned automatically.");

  const guessed = guessPerSide(printed, sides, documentType);
  const digitReads = {};
  const nameReads = {};
  for (const [index, photo] of photos.entries()) {
    const found = await rereadDigits(photo, printed[index].rows);
    for (const [field, value] of Object.entries(found)) if (!digitReads[field]) digitReads[field] = value;
    if (code.status !== "read" && printed[index].engine !== "paddle") {
      const names = await rereadArabicNames(photo, printed[index].rows);
      for (const [field, value] of Object.entries(names)) if (!nameReads[field]) nameReads[field] = value;
    }
  }

  const confidence = {};
  const sources = {};
  let details;
  let checks = null;
  let status;

  if (code.status === "read") {
    status = "read";
    details = { ...code.details };
    checks = code.checks;
    for (const field of ["documentNumber", "issuingCountry", "nationality", "dateOfBirth", "expiryDate"]) {
      if (details[field]) {
        sources[field] = "mrz";
        confidence[field] = code.failedFields.has(field) ? CONFIDENCE.mrzInvalid : CONFIDENCE.mrzValid;
      }
    }
    const names = code.nameField ? namesFromPrintedText(code.nameField, allLines) : null;
    if (names) {
      details.surname = names.surname;
      details.givenNames = names.givenNames;
    }
    checks.namesMatchPrintedText = Boolean(names);
    const consistency = [];
    for (const field of ["documentNumber", "dateOfBirth", "expiryDate"]) {
      const printedValue = guessed[field] && guessed.found[field] === "label" ? guessed[field] : "";
      if (code.details[field] && printedValue) {
        const same = westernDigits(printedValue).replace(/[^0-9A-Z-]/gi, "").toUpperCase() === code.details[field].replace(/[^0-9A-Z-]/gi, "").toUpperCase();
        consistency.push({ field, mrz: code.details[field], printed: printedValue, same });
      }
    }
    checks.consistency = consistency;
    if (consistency.some((item) => !item.same)) {
      warnings.push("The machine-readable zone and the printed text disagree on " + consistency.filter((i) => !i.same).map((i) => i.field).join(", ") + ". Check these details.");
    }
    for (const field of ["surname", "givenNames"]) {
      if (details[field]) {
        sources[field] = "mrz";
        confidence[field] = names ? CONFIDENCE.mrzName : CONFIDENCE.mrzNameUnconfirmed;
      }
    }
    for (const field of ["nationality", "issueDate", "expiryDate"]) {
      if (!details[field] && (guessed[field] || digitReads[field])) {
        const digit = digitReads[field];
        details[field] = digit && (digit.arabic || !guessed[field]) ? digit.value : guessed[field];
        sources[field] = digit && details[field] === digit.value ? "digits" : "printed";
        confidence[field] = digit && details[field] === digit.value ? digit.confidence : CONFIDENCE.label;
      }
    }
    if (!names) warnings.push("Check the names carefully: they could not be matched with the names printed on the document.");
    if (!checks.checkDigitsValid) {
      warnings.push(`Some characters were probably misread: the check digits don't match (${checks.failedCheckDigits.join(", ")}). ` +
        "Check every detail carefully, or take a sharper photo.");
    }
    if (!checks.countryCodesRecognised) warnings.push("A country code is not a recognised country code. Check the issuing country and the nationality.");
    if (checks.expired) warnings.push(`This document expired on ${details.expiryDate}, so it can't be saved.`);
  } else {
    const tokens = textTokens(allText);
    const hasDate = tokens.some((token) => token.startsWith("D") && token.includes("-")) || Object.keys(digitReads).length > 0;
    const looksLikeDocument = hasDate || labelCount(allLines.join("\n")) >= MIN_LABELS;
    const wordCount = printed.reduce((sum, one) => sum + one.wordCount, 0);
    if (wordCount < MIN_WORDS || !looksLikeDocument) return { status: "no-text", quality };

    status = "typed";
    details = { ...guessed };
    for (const field of ["surname", "givenNames"]) {
      if (details[field] && details[field].split(/\s+/).some((word) => /[A-Za-z]/.test(word) && ARABIC_LETTER.test(word))) {
        details[field] = "";
        delete guessed.found[field];
      }
    }
    for (const [field, how] of Object.entries(guessed.found)) {
      sources[field] = how === "label" ? "printed" : "inferred";
      confidence[field] = how === "label" ? CONFIDENCE.label : CONFIDENCE.inferred;
    }
    const paddle = printed[0] && printed[0].engine === "paddle";
    const paddleConfidence = (value) => {
      const digits = westernDigits(String(value)).replace(/\D/g, "");
      const parts = digits.length === 8 && /^\d{4}-\d{2}-\d{2}$/.test(value) ? [digits.slice(0, 4), digits.slice(4, 6), digits.slice(6)] : [digits];
      let best = 0;
      for (const one of printed) {
        for (const row of one.rows) {
          const rowDigits = westernDigits(row.text).replace(/\D/g, "");
          if (parts.every((part) => rowDigits.includes(part))) {
            const numeric = row.words.filter((word) => /[\d٠-٩۰-۹]/.test(word.text));
            if (numeric.length) best = Math.max(best, Math.min(...numeric.map((word) => word.confidence / 100)));
          }
        }
      }
      return best;
    };
    for (const [field, digit] of Object.entries(digitReads)) {
      const disagree = paddle && details[field] && details[field] !== digit.value && digit.confidence > paddleConfidence(details[field]);
      if (!details[field] || sources[field] === "inferred" || (!paddle && digit.arabic) || disagree) {
        details[field] = digit.value;
        sources[field] = "digits";
        confidence[field] = digit.confidence;
      }
    }
    for (const [field, name] of Object.entries(nameReads)) {
      if (!details[field] || ARABIC_LETTER.test(details[field])) {
        details[field] = name.value;
        sources[field] = "printed";
        confidence[field] = Math.max(name.confidence, CONFIDENCE.label);
      }
    }
    if (printed.some((one) => one.hasCodeLines)) {
      warnings.push("This photo seems to have a machine-readable code, but it couldn't be read. A sharper photo of the side with the code lets us read the details for you.");
    }
    if (!details.expiryDate && !guessed.hasExpiryLabel && documentType !== "passport") {
      warnings.push('No expiry date was found on the photo. If your document has none, tick "No expiry date"; otherwise type it as printed.');
    }
  }

  const regionPass = { ran: false };
  const digitsOf = (value) => westernDigits(String(value)).replace(/\D/g, "");
  if (status === "typed" && printed[0] && printed[0].engine === "paddle") {
    const lengths = numberLengths(details.issuingCountry, documentType);
    if (details.documentNumber && lengths && !lengths.includes(digitsOf(details.documentNumber).length)) {
      regionPass.rejected = { documentNumber: `the number read had ${digitsOf(details.documentNumber).length} digits; this card's has ${lengths.join(" or ")}` };
      details.documentNumber = "";
      delete sources.documentNumber;
      delete confidence.documentNumber;
    }
    const need = ["dateOfBirth", "documentNumber"].filter((field) => !details[field]);
    const index = sides.indexOf("front") >= 0 ? sides.indexOf("front") : 0;
    if (need.length && photos[index]) {
      const regions = await readFieldRegions(photos[index].upright, {
        baseLines: printed[index].paddleLines || [], need, documentType, country: details.issuingCountry,
      }).catch((error) => ({ fields: {}, attempts: [], error: error.message }));
      Object.assign(regionPass, { ran: true, photo: index, ...regions });
      for (const [field, found] of Object.entries(regions.fields || {})) {
        if (found.value && !details[field]) {
          details[field] = found.value;
          sources[field] = "region";
          confidence[field] = found.status === "extracted" ? found.confidence : Math.min(found.confidence, 0.6);
        }
      }
    }
  }

  let fallbackText = "";
  const stillMissing = () => expectedFields(documentType).filter((field) => !details[field] && !(field === "expiryDate" && !guessed.hasExpiryLabel));
  if (status === "typed" && printed[0] && printed[0].engine === "paddle" && stillMissing().length > 0) {
    const fallback = await Promise.all(photos.map((photo) => readTesseractText(photo)));
    fallbackText = fallback.map((one) => one.text).join("\n");
    const second = guessPerSide(fallback, sides, documentType);
    for (const [index, photo] of photos.entries()) {
      const names = await rereadArabicNames(photo, fallback[index].rows);
      for (const [field, name] of Object.entries(names)) {
        if (!details[field] && second[field] && ARABIC_LETTER.test(second[field])) {
          second[field] = name.value;
          second.found[field] = "label";
        }
      }
    }
    for (const field of stillMissing()) {
      if (second[field] && second.found[field]) {
        details[field] = second[field];
        sources[field] = second.found[field] === "label" ? "printed-tesseract" : "inferred";
        confidence[field] = second.found[field] === "label" ? CONFIDENCE.label * 0.9 : CONFIDENCE.inferred;
      }
    }
  }

  const todayText = todayIso();
  const birthYear = Number((details.dateOfBirth || "").slice(0, 4));
  const thisYear = Number(todayText.slice(0, 4));
  const implausible = [];
  if (details.dateOfBirth && (details.dateOfBirth > todayText || birthYear < thisYear - 120)) implausible.push("dateOfBirth");
  if (details.issueDate && (details.issueDate > todayText || (details.dateOfBirth && details.issueDate <= details.dateOfBirth))) implausible.push("issueDate");
  if (details.expiryDate && details.issueDate && details.expiryDate <= details.issueDate) implausible.push("expiryDate");
  for (const field of implausible) {
    details[field] = "";
    delete confidence[field];
    delete sources[field];
  }
  if (implausible.length) warnings.push("A date read on the photo was not possible and was left empty: please type it as printed.");
  const lengths = numberLengths(details.issuingCountry, documentType);
  if (status === "typed" && details.documentNumber && lengths && !lengths.includes(digitsOf(details.documentNumber).length)) {
    regionPass.rejected = { ...(regionPass.rejected || {}), documentNumber: "the number read has the wrong number of digits for this card" };
    details.documentNumber = "";
    delete confidence.documentNumber;
    delete sources.documentNumber;
  }
  if (status === "typed" && details.documentNumber && /^[\d٠-٩۰-۹\s]+$/.test(details.documentNumber)) {
    details.documentNumber = westernDigits(details.documentNumber).replace(/\s/g, "");
  }

  const tokens = new Set(textTokens(allText + "\n" + fallbackText));
  for (const digit of Object.values(digitReads)) {
    tokens.add(/^\d{4}-\d{2}-\d{2}$/.test(digit.value) ? "D" + digit.value : westernDigits(digit.value));
  }
  for (const found of Object.values(regionPass.fields || {})) {
    if (found.value) tokens.add(/^\d{4}-\d{2}-\d{2}$/.test(found.value) ? "D" + found.value : found.value);
  }

  const missing = expectedFields(documentType).filter((field) => !details[field]);
  const fieldStatus = fieldStatuses({ details, sources, confidence, documentType, sides, regionPass, guessed, printed, code });
  for (const [field, info] of Object.entries(fieldStatus)) {
    if (info.status === "needs_confirmation" && details[field] && (field === "documentNumber" || field === "dateOfBirth")) {
      warnings.push(`Check the ${FIELD_NAMES[field]} carefully: ${info.reason}.`);
    }
  }
  if (missing.some((field) => !(field === "expiryDate" && fieldStatus.expiryDate.status === "not_found"))) {
    warnings.push("Some details could not be read reliably and were left empty: please type them exactly as printed, or retake the photo.");
  }
  for (const field of Object.keys(confidence)) confidence[field] = Math.round(confidence[field] * 100) / 100;

  return {
    status,
    documentType,
    details,
    checks,
    warnings,
    confidence,
    sources,
    missing,
    quality,
    rotated,
    ocrConfidence: Math.round(printed.reduce((sum, one) => sum + one.confidence, 0) / Math.max(printed.length, 1)),
    engine: printed[0] ? printed[0].engine : "tesseract",
    sides,
    swapped,
    extra: extraDetails(allLines.length ? printed.flatMap((one) => one.text.split("\n")) : []),
    tokens: [...tokens],
    fieldStatus,
    diagnostics: process.env.NODE_ENV === "production" ? undefined : {
      engine: printed[0] ? printed[0].engine : "tesseract",
      models: printedEngine() === "paddle"
        ? { folder: MODEL_DIR, detection: "PP-OCRv5 mobile det (ONNX)", recognition: "PP-OCRv5 Arabic + English mobile rec (ONNX)", mrz: "Tesseract mrz + mrz package" }
        : { printed: "Tesseract.js", mrz: "Tesseract mrz + mrz package" },
      photos: photos.map((photo, index) => ({ side: sides[index], tiltMeasured: photo.tilt, turnedBy: photo.skew, quality: quality[index] })),
      regionPass: regionPass.ran ? {
        photo: regionPass.photo, ms: regionPass.ms, lines: regionPass.lines, attempts: regionPass.attempts, error: regionPass.error,
        fields: Object.fromEntries(Object.entries(regionPass.fields || {}).map(([k, v]) => [k, { status: v.status, reason: v.reason, region: v.region, confidence: v.confidence, votes: v.votes, readings: v.readings }])),
      } : null,
      rejected: regionPass.rejected || null,
      fallbackUsed: Boolean(fallbackText),
    },
  };
}

const FIELD_NAMES = { documentNumber: "card number", dateOfBirth: "date of birth", expiryDate: "expiry date", issueDate: "issue date", surname: "surname", givenNames: "given names", nationality: "nationality", issuingCountry: "issuing country" };

function fieldStatuses({ details, sources, confidence, documentType, sides, regionPass, guessed, printed, code }) {
  const statuses = {};
  const labelSeen = (kind) => printed.some((one) => (one.rows || []).some((row) => row.kinds && row.kinds.has(kind)));
  const kindOf = { surname: "surname", givenNames: "givenNames", documentNumber: "number", dateOfBirth: "birth", expiryDate: "expiry", issueDate: "issued", nationality: "nationality" };
  for (const field of [...FIELDS, "issueDate"]) {
    const value = details[field];
    const source = sources[field];
    const sure = confidence[field];
    const region = regionPass.fields && regionPass.fields[field];
    if (field === "nationality" && documentType === "driving_licence") {
      statuses[field] = { status: "not_applicable", reason: "a driving licence doesn't show a nationality" };
    } else if (value) {
      if (source === "region" && region) {
        statuses[field] = { status: region.status, reason: region.reason, source };
      } else if (field === "nationality" && source === "inferred") {
        statuses[field] = { status: "derived", reason: "not printed as such: taken from the country that issued the card", source };
      } else if (source === "inferred") {
        statuses[field] = { status: "needs_confirmation", reason: "worked out from the document, not read next to its label", source };
      } else if (sure !== undefined && sure < 0.8) {
        statuses[field] = { status: "needs_confirmation", reason: "read with low confidence", source };
      } else {
        statuses[field] = { status: "extracted", reason: source === "mrz" ? "read from the machine-readable zone" : "read next to its printed label", source };
      }
    } else if (region) {
      statuses[field] = { status: region.status === "not_found" ? "not_found" : "unreadable", reason: region.reason };
    } else if (regionPass.rejected && regionPass.rejected[field]) {
      statuses[field] = { status: "unreadable", reason: regionPass.rejected[field] };
    } else if (field === "issueDate" && documentType === "id_card" && code.status !== "read" && !sides.includes("back")) {
      statuses[field] = { status: "on_other_side", reason: "usually printed on the back of the card, which wasn't sent" };
    } else if (kindOf[field] && labelSeen(kindOf[field])) {
      statuses[field] = { status: "unreadable", reason: "its label was found, but the value could not be read" };
    } else if (field === "expiryDate" && !(guessed && guessed.hasExpiryLabel)) {
      statuses[field] = { status: "not_found", reason: "no expiry date was found on the photo; if the document has none, tick \"No expiry date\"" };
    } else {
      statuses[field] = { status: "not_found", reason: "not found on the photo" };
    }
  }
  return statuses;
}

const TEXT_SHARPNESS = 1.2;
const READABILITY = 0.8;
async function calibrateQuality(quality, photos, printed) {
  for (const [index, measured] of quality.entries()) {
    const lines = printed[index] && printed[index].paddleLines;
    if (!measured || !lines) continue;
    const texty = lines.filter((line) => !line.alternate && (line.text.match(/\p{L}/gu) || []).length >= 3).sort((a, b) => b.confidence - a.confidence);
    if (texty.length < 3) continue;
    const confidences = texty.map((line) => line.confidence).sort((a, b) => a - b);
    measured.readability = Math.round(confidences[Math.floor(confidences.length / 2)] * 100) / 100;
    measured.textSharpness = await textSharpness(photos[index].upright, texty).catch(() => null);
    const softText = measured.textSharpness !== null && measured.textSharpness < TEXT_SHARPNESS;
    const blurry = measured.sharpness < QUALITY_LIMITS.minSharpness && (softText || measured.readability < READABILITY);
    measured.problems = measured.problems.filter((problem) => problem !== "blurry");
    if (blurry) measured.problems.push("blurry");
    measured.ok = measured.problems.length === 0;
  }
}

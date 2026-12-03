import fs from "fs";
import sharp from "sharp";
import { decrypt } from "../server/utils/secrets.js";
import { readText, paddleAvailable } from "../server/utils/ocr/paddle.js";
import { measureQuality, estimateSkew } from "../server/utils/ocr/image-prep.js";
import { readDocument, closeDocumentReader, printedEngine } from "../server/utils/document-reader.js";
import { lineKinds, plain } from "../server/utils/printed-text.js";

const args = process.argv.slice(2);
const type = (args.find((a) => a.startsWith("--type=")) || "--type=id_card").slice(7);
const files = args.filter((a) => !a.startsWith("--"));
const load = (file) => decrypt(fs.readFileSync(file), "identity-files");

const SAFE = new Set(["الاسم", "اسم", "الشهرة", "اسم الاب", "اسم الأب", "اسم الام وشهرتها", "اسم الأم وشهرتها", "محل الولادة", "تاريخ الولادة",
  "رقم الهوية", "رقم البطاقة", "الجنسية", "الجمهورية اللبنانية", "وزارة الداخلية والبلديات", "بطاقة هوية", "الجنس", "الوضع العائلي", "رقم السجل",
  "تاريخ الاصدار", "تاريخ الإصدار", "المحافظة", "القضاء", "الحمهورية", "الجمهورية", "اللبنانية", "وزارة", "الداخلية", "والبلديات", "بطاقة", "هوية",
  "رقم", "تاريخ", "الولادة", "محل", "الاب", "الأب", "الام", "الأم", "وشهرتها", "الهوية", "البطاقة", "LEBANESE", "REPUBLIC", "IDENTITY", "CARD"].map((w) => plain(w)));

function mask(text) {
  const words = String(text).split(/\s+/).filter(Boolean);
  return words.map((word) => {
    if (SAFE.has(plain(word))) return word;
    const arabicDigits = (word.match(/[٠-٩۰-۹]/g) || []).length;
    const digits = (word.match(/[0-9]/g) || []).length;
    const arabic = (word.match(/[ء-ي]/g) || []).length;
    const latin = (word.match(/[A-Za-z]/g) || []).length;
    const other = word.length - arabicDigits - digits - arabic - latin;
    const parts = [];
    if (arabic) parts.push(`${arabic}ar`);
    if (latin) parts.push(`${latin}lat`);
    if (arabicDigits) parts.push(`${arabicDigits}٠-٩`);
    if (digits) parts.push(`${digits}0-9`);
    if (other) parts.push(`${other}sym`);
    return `[${parts.join("+")}]`;
  }).join(" ");
}

const t0 = Date.now();
console.log(`engine for printed text: ${printedEngine()} (PaddleOCR models present: ${paddleAvailable()}), document type: ${type}`);
const buffers = files.map(load);
for (const [index, buffer] of buffers.entries()) {
  const meta = await sharp(buffer).metadata();
  const quality = await measureQuality(buffer);
  console.log(`\n== photo ${index + 1}: ${meta.format} ${meta.width}x${meta.height}, EXIF orientation ${meta.orientation || 1}, ${Math.round(buffer.length / 1024)} KB`);
  console.log(`quality: ${JSON.stringify(quality)}`);
  console.log(`skew estimate: ${await estimateSkew(buffer)} degrees`);
  const upright = await sharp(buffer).rotate().png().toBuffer();
  const { lines, width, height } = await readText(upright);
  console.log(`PaddleOCR boxes: ${lines.length} (image ${width}x${height})`);
  for (const line of lines) {
    const kinds = [...lineKinds(line.text)].join(",");
    const box = `x${(line.x0 / width).toFixed(2)}-${(line.x1 / width).toFixed(2)} y${(line.y0 / height).toFixed(2)}-${(line.y1 / height).toFixed(2)}`;
    console.log(`  ${box} h${Math.round(line.y1 - line.y0)}px conf ${line.confidence.toFixed(2)} ${line.script.padEnd(6)} ${kinds ? "{" + kinds + "} " : ""}${mask(line.text)}`);
  }
}
const result = await readDocument(buffers.length === 1 ? buffers[0] : buffers, type);
console.log(`\n== result: status ${result.status}, engine ${result.engine}, sides ${JSON.stringify(result.sides)}, swapped ${result.swapped}, ${Date.now() - t0} ms total`);
for (const [field, value] of Object.entries(result.details || {})) {
  console.log(`  ${field.padEnd(15)} ${value ? "FILLED " + mask(value) : "EMPTY"}  source=${(result.sources || {})[field] || "-"} conf=${(result.confidence || {})[field] ?? "-"}`);
}
console.log(`missing: ${JSON.stringify(result.missing)}`);
console.log("field statuses:");
for (const [field, info] of Object.entries(result.fieldStatus || {})) console.log(`  ${field.padEnd(15)} ${info.status.padEnd(19)} ${info.reason}`);
const diag = result.diagnostics || {};
console.log("photos:", JSON.stringify(diag.photos));
if (diag.regionPass) {
  console.log(`region pass: ${diag.regionPass.ms} ms, ${diag.regionPass.lines} lines, ${diag.regionPass.attempts.length} attempts`);
  for (const [field, info] of Object.entries(diag.regionPass.fields)) console.log(`  ${field}: ${JSON.stringify(info)}`);
}
console.log("rejected:", JSON.stringify(diag.rejected), "tesseract fallback used:", diag.fallbackUsed);
console.log(`warnings: ${JSON.stringify(result.warnings, null, 1)}`);
console.log(`extra (reviewer-only) fields found: ${Object.keys(result.extra || {}).join(", ") || "none"}`);
await closeDocumentReader();

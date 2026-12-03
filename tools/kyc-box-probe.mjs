import fs from "fs";
import sharp from "sharp";
import { decrypt } from "../server/utils/secrets.js";
import { readText, recognizeLine, DIGIT_CHARS } from "../server/utils/ocr/paddle.js";

const raw = fs.readFileSync(process.argv[2]);
const buffer = raw.subarray(0, 6).toString() === "ETENC1" ? decrypt(raw, "identity-files") : raw;
const image = await sharp(buffer).rotate().png().toBuffer();
const { width, height } = await sharp(image).metadata();

const shape = (text) => {
  const ar = (text.match(/[٠-٩۰-۹]/g) || []).length;
  const we = (text.match(/[0-9]/g) || []).length;
  const letters = (text.match(/[ء-يA-Za-z]/g) || []).length;
  const sep = (text.match(/[/.\-]/g) || []).length;
  return `${ar}ar-digits ${we}w-digits ${letters}letters ${sep}sep words:${text.split(/\s+/).filter(Boolean).length}`;
};
const digitsOnly = async (crop) => {
  const r = await recognizeLine(crop, "ar", DIGIT_CHARS);
  return `${shape(r.text)} conf ${r.confidence.toFixed(2)} min ${r.minConfidence.toFixed(2)}`;
};

const { lines } = await readText(image);
console.log(`image ${width}x${height}, ${lines.length} boxes`);
for (const line of lines) {
  const left = Math.floor(line.x0), top = Math.floor(line.y0);
  const w = Math.min(width - left, Math.ceil(line.x1 - line.x0)), h = Math.min(height - top, Math.ceil(line.y1 - line.y0));
  const crop = await sharp(image).extract({ left, top, width: w, height: h }).png().toBuffer();
  console.log(`x${(line.x0 / width).toFixed(2)}-${(line.x1 / width).toFixed(2)} y${(line.y0 / height).toFixed(2)}-${(line.y1 / height).toFixed(2)} conf ${line.confidence.toFixed(2)}`);
  console.log(`    free:   ${shape(line.text)}`);
  console.log(`    digits: ${await digitsOnly(crop)}`);
}

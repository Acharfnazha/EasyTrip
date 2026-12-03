import fs from "fs";
import sharp from "sharp";
import { decrypt } from "../server/utils/secrets.js";
import { readText } from "../server/utils/ocr/paddle.js";
import { textAngle } from "../server/utils/ocr/paddle.js";

const buffer = decrypt(fs.readFileSync(process.argv[2]), "identity-files");
const skew = -(await textAngle(await sharp(buffer).rotate().png().toBuffer())).angle;
const upright = await sharp(buffer).rotate().rotate(skew, { background: "#ffffff" }).png().toBuffer();
const meta = await sharp(upright).metadata();
console.log(`deskew ${skew}, after: ${(await textAngle(upright)).angle}; image ${meta.width}x${meta.height}`);

async function maxChannel(png) {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const out = Buffer.alloc(info.width * info.height);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]);
  return sharp(out, { raw: { width: info.width, height: info.height, channels: 1 } }).normalize().png().toBuffer();
}

const shape = (text) => {
  const ar = (text.match(/[٠-٩]/g) || []).length;
  const we = (text.match(/[0-9]/g) || []).length;
  const letters = (text.match(/[ء-ي A-Za-z]/g) || []).length;
  return `${ar} Arabic-Indic digits, ${we} Western digits, ${letters} letters/spaces, ${text.length - ar - we - letters} other`;
};

const top = Math.round(meta.height * 0.62);
const region = await sharp(upright).extract({ left: 0, top, width: meta.width, height: meta.height - top }).png().toBuffer();
const variants = {
  color: region,
  gray: await sharp(region).grayscale().normalize().png().toBuffer(),
  clahe: await sharp(region).grayscale().clahe({ width: 64, height: 64, maxSlope: 3 }).png().toBuffer(),
  maxChannel: await maxChannel(region),
};
for (const [name, image] of Object.entries(variants)) {
  for (const options of [{ maxSide: 1600, upscale: true }, { maxSide: 1600, upscale: true, detThreshold: 0.2, boxThreshold: 0.35 }]) {
    const { lines } = await readText(image, options);
    const digitLines = lines.filter((l) => /[0-9٠-٩]/.test(l.text));
    console.log(`\n${name} det=${options.detThreshold || 0.3}: ${lines.length} boxes, ${digitLines.length} with digits`);
    for (const line of digitLines) {
      console.log(`   y${((line.y0 / 1600) * 100).toFixed(0)}% conf ${line.confidence.toFixed(2)}: ${shape(line.text)}`);
    }
  }
}

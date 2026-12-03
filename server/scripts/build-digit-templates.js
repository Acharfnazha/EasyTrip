import fs from "fs";
import path from "path";
import sharp from "sharp";
import { fileURLToPath } from "url";
import { binarize, components, featureGrid } from "../utils/ocr/glyphs.js";

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "utils", "ocr", "digit-templates.json");
const FONTS = ["Arial", "Tahoma", "Segoe UI", "Times New Roman", "Calibri", "Verdana", "Courier New", "Traditional Arabic", "Simplified Arabic", "Sakkal Majalla"];
const WEIGHTS = ["normal", "bold"];
const ARABIC = "٠١٢٣٤٥٦٧٨٩";
const WESTERN = "0123456789";
const SIZE = 96;

async function glyphsOf(text, font, weight) {
  const spaced = [...text].join("   ");
  const width = 120 + spaced.length * SIZE * 0.6;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${SIZE * 2}">
    <rect width="100%" height="100%" fill="#fff"/>
    <text x="40" y="${SIZE * 1.4}" font-family="${font}" font-weight="${weight}" font-size="${SIZE}" fill="#000" xml:space="preserve">${spaced}</text></svg>`;
  const { data, info } = await sharp(Buffer.from(svg)).grayscale().raw().toBuffer({ resolveWithObject: true });
  const ink = binarize(data);
  const shapes = components(ink, info.width, info.height).filter((shape) => shape.area > 6).sort((a, b) => a.x0 - b.x0);
  return { shapes, width: info.width };
}

async function main() {
  const templates = [];
  for (const font of FONTS) {
    for (const weight of WEIGHTS) {
      for (const [script, digits] of [["arabic", ARABIC], ["western", WESTERN]]) {
        const { shapes, width } = await glyphsOf(digits, font, weight);
        if (shapes.length !== digits.length) continue;
        const ordered = script === "arabic" && shapes.length === 10 && isRightToLeft(shapes) ? [...shapes].reverse() : shapes;
        const tallest = Math.max(...ordered.map((shape) => shape.y1 - shape.y0 + 1));
        ordered.forEach((shape, index) => {
          templates.push({
            char: digits[index], value: String(index), script, font, weight,
            aspect: +((shape.x1 - shape.x0 + 1) / (shape.y1 - shape.y0 + 1)).toFixed(3),
            height: +((shape.y1 - shape.y0 + 1) / tallest).toFixed(3),
            grid: featureGrid(shape, width),
          });
        });
      }
      const { shapes, width } = await glyphsOf("/", font, weight);
      if (shapes.length === 1) {
        templates.push({ char: "/", value: "/", script: "separator", font, weight,
          aspect: +((shapes[0].x1 - shapes[0].x0 + 1) / (shapes[0].y1 - shapes[0].y0 + 1)).toFixed(3), height: 1, grid: featureGrid(shapes[0], width) });
      }
    }
  }
  fs.writeFileSync(out, JSON.stringify({ size: 16, count: templates.length, templates }));
  const fonts = new Set(templates.map((t) => t.font + " " + t.weight + " " + t.script));
  console.log(`${templates.length} templates from ${fonts.size} font/script combinations written to ${out}`);
}

function isRightToLeft(shapes) {
  const areas = shapes.map((shape) => shape.area);
  return areas.indexOf(Math.min(...areas)) === shapes.length - 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

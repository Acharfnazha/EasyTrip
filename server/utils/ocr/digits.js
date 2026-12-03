import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { binarize, components, featureGrid, similarity } from "./glyphs.js";

const TEMPLATES = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "digit-templates.json"), "utf8")).templates;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
}

export function readDigits(pixels, width, height, script = "any") {
  const ink = binarize(pixels);
  let shapes = components(ink, width, height);
  const minArea = Math.max(4, Math.round(width * height * 0.00015));
  shapes = shapes.filter((shape) => shape.area >= minArea);
  shapes = shapes.filter((shape) => !(shape.y0 <= 0 && shape.y1 >= height - 1));
  if (shapes.length === 0) return null;

  const tall = shapes.map((shape) => shape.y1 - shape.y0 + 1);
  const lineHeight = median(tall.filter((h) => h >= Math.max(...tall) * 0.5));
  const main = shapes.filter((shape) => shape.y1 - shape.y0 + 1 >= lineHeight * 0.5);
  const lineTop = median(main.map((shape) => shape.y0));
  const lineBottom = median(main.map((shape) => shape.y1));
  shapes = shapes.filter((shape) => shape.y1 >= lineTop - lineHeight * 0.3 && shape.y0 <= lineBottom + lineHeight * 0.3);
  shapes.sort((a, b) => a.x0 - b.x0);

  const pool = TEMPLATES.filter((t) => script === "any" || t.script === script || t.script === "separator");
  const glyphs = [];
  for (const shape of shapes) {
    const w = shape.x1 - shape.x0 + 1;
    const h = shape.y1 - shape.y0 + 1;
    if (h < lineHeight * 0.45 && w < lineHeight * 0.6) {
      const nearBaseline = shape.y0 > lineTop + lineHeight * 0.55;
      if (script === "arabic" || (script === "any" && !nearBaseline)) glyphs.push({ char: "٠", value: "0", score: 0.75 });
      else glyphs.push({ char: ".", value: ".", score: 0.75 });
      continue;
    }
    const grid = featureGrid(shape, width);
    const aspect = w / h;
    let best = null;
    for (const template of pool) {
      const shapeScore = similarity(grid, template.grid);
      const penalty = 0.25 * Math.abs(Math.log((aspect + 0.05) / (template.aspect + 0.05)));
      const score = shapeScore - penalty;
      if (!best || score > best.score) best = { char: template.char, value: template.value, script: template.script, score };
    }
    glyphs.push(best);
  }
  const digitGlyphs = glyphs.filter((glyph) => /\d/.test(glyph.value));
  if (digitGlyphs.length === 0) return null;
  const confidence = Math.max(0, Math.min(1, glyphs.reduce((sum, glyph) => sum + glyph.score, 0) / glyphs.length));
  const scripts = digitGlyphs.map((glyph) => glyph.script).filter(Boolean);
  return {
    text: glyphs.map((glyph) => glyph.value).join(""),
    digits: digitGlyphs.map((glyph) => glyph.value).join(""),
    confidence: Math.round(confidence * 100) / 100,
    script: scripts.filter((s) => s === "arabic").length > scripts.length / 2 ? "arabic" : "western",
    glyphs,
  };
}

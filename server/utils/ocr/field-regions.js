import sharp from "sharp";
import { readText, recognizeLine, DIGIT_CHARS } from "./paddle.js";
import { lineKinds, datesIn, westernDigits } from "../printed-text.js";

const NUMBER_LENGTHS = { LBN: { id_card: [12] } };
export function numberLengths(country, documentType) {
  return (NUMBER_LENGTHS[country] && NUMBER_LENGTHS[country][documentType]) || null;
}

const DETECT_SIDE = 1920;
const MAX_DETECT_SIDE = 2560;
const DEFAULT_BUDGET_MS = 25000;
const NUMBER_LEFT = [1, 1.5, 2, 2.5];
const NUMBER_RIGHT = [0.5, 1];
const DATE_EXTENT = [0.2, 0.3, 0.4, 0.5, 0.6];
const PADDING = [-0.2, -0.12, -0.05];
const MIN_SUPPORT = { votes: 4, share: 0.1 };
const SURE = { votes: 6, share: 0.45, margin: 2, confidence: 0.8, position: 0.7 };

const DIGIT = /[0-9٠-٩۰-۹]/;
const digitCount = (text) => (String(text).match(/[0-9٠-٩۰-۹]/g) || []).length;
const letterCount = (text) => (String(text).match(/\p{L}/gu) || []).length;

async function variantsOf(image) {
  const { data, info } = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const maxChannel = Buffer.alloc(info.width * info.height);
  for (let i = 0; i < maxChannel.length; i++) maxChannel[i] = Math.max(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]);
  return {
    color: await sharp(image).removeAlpha().png().toBuffer(),
    gray: await sharp(image).grayscale().normalize().toColourspace("srgb").png().toBuffer(),
    maxChannel: await sharp(maxChannel, { raw: { width: info.width, height: info.height, channels: 1 } }).normalize().toColourspace("srgb").png().toBuffer(),
    contrast: await sharp(image).grayscale().clahe({ width: 48, height: 48, maxSlope: 3 }).toColourspace("srgb").png().toBuffer(),
  };
}

function clip(box, width, height) {
  const x0 = Math.max(0, Math.floor(box.x0));
  const y0 = Math.max(0, Math.floor(box.y0));
  const x1 = Math.min(width, Math.ceil(box.x1));
  const y1 = Math.min(height, Math.ceil(box.y1));
  return x1 - x0 >= 6 && y1 - y0 >= 6 ? { left: x0, top: y0, width: x1 - x0, height: y1 - y0 } : null;
}

function rowOverlap(a, b) {
  const overlap = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return overlap / Math.max(1, Math.min(a.y1 - a.y0, b.y1 - b.y0));
}

const union = (boxes) => ({
  x0: Math.min(...boxes.map((b) => b.x0)), y0: Math.min(...boxes.map((b) => b.y0)),
  x1: Math.max(...boxes.map((b) => b.x1)), y1: Math.max(...boxes.map((b) => b.y1)),
});

const EARLY_STOP_CROPS = 6;
async function readGrid(variants, crops, context, field, enough = () => false) {
  const { width, height, attempts } = context;
  const readings = [];
  for (const crop of crops) {
    const area = clip(crop, width, height);
    if (!area) continue;
    const started = Date.now();
    const shapes = [];
    for (const [name, image] of Object.entries(variants)) {
      const piece = await sharp(image).extract(area).png().toBuffer();
      const result = await recognizeLine(piece, "ar", DIGIT_CHARS);
      const kept = result.chars.filter((c) => c.p >= 0.3);
      const text = kept.map((c) => c.char).join("");
      const confidence = kept.length ? kept.reduce((sum, c) => sum + c.p, 0) / kept.length : 0;
      const digits = westernDigits(text).replace(/\D/g, "");
      readings.push({ variant: name, text, digits, confidence, digitXs: kept.filter((c) => DIGIT.test(c.char)).map((c) => c.x) });
      shapes.push(`${digits.length}`);
    }
    attempts.push({
      field,
      step: `crop x${(crop.x0 / width).toFixed(2)}-${(crop.x1 / width).toFixed(2)} y${(crop.y0 / height).toFixed(2)}-${(crop.y1 / height).toFixed(2)}`,
      ms: Date.now() - started,
      shape: `digits per preprocessing ${shapes.join("/")}`,
    });
    if (crops.indexOf(crop) + 1 >= EARLY_STOP_CROPS && crops.indexOf(crop) + 1 < crops.length && enough(readings)) {
      attempts.push({ field, step: `stopped after ${crops.indexOf(crop) + 1} of ${crops.length} crops: the readings already agree`, ms: 0, shape: "" });
      break;
    }
  }
  return readings;
}

export function decide(candidates, total) {
  const groups = new Map();
  for (const { value, confidence, flag } of candidates) {
    const group = groups.get(value) || { value, votes: 0, weight: 0, flags: 0 };
    group.votes++;
    group.weight += confidence;
    if (flag) group.flags++;
    groups.set(value, group);
  }
  const ranked = [...groups.values()].sort((a, b) => b.weight - a.weight);
  if (!ranked.length || ranked[0].votes < MIN_SUPPORT.votes || ranked[0].votes / total < MIN_SUPPORT.share) return null;
  const [best, second] = ranked;
  const totalWeight = ranked.reduce((sum, group) => sum + group.weight, 0);
  const share = best.weight / totalWeight;
  const margin = second ? best.weight / second.weight : Infinity;
  const confidence = best.weight / best.votes;
  let sure = best.votes >= SURE.votes && share >= SURE.share && margin >= SURE.margin && confidence >= SURE.confidence;
  let positions = null;
  if (!sure && candidates.length >= SURE.votes && candidates.every((c) => c.value.length === best.value.length)) {
    const length = best.value.length;
    let composite = "";
    let weakest = 1;
    for (let i = 0; i < length; i++) {
      const tally = new Map();
      for (const c of candidates) tally.set(c.value[i], (tally.get(c.value[i]) || 0) + c.confidence);
      const [char, weight] = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
      composite += char;
      weakest = Math.min(weakest, weight / totalWeight);
    }
    positions = Math.round(weakest * 100) / 100;
    if (composite === best.value && weakest >= SURE.position && confidence >= SURE.confidence) sure = true;
  }
  const reported = Math.round(Math.min(0.97, confidence * (0.5 + 0.5 * share)) * 100) / 100;
  if (reported < SURE.confidence) sure = false;
  return {
    positions,
    value: best.value,
    sure,
    flagged: best.flags > best.votes / 2,
    votes: best.votes,
    valid: candidates.length,
    total,
    competing: second ? second.votes : 0,
    confidence: reported,
  };
}

const summary = (decision) => `${decision.votes} of ${decision.total} readings agree` +
  (decision.competing ? ` (${decision.competing} read something else)` : "");

const LABELLED_ELSEWHERE = (kinds) => kinds.has("birth") || kinds.has("issued") || kinds.has("expiry") || kinds.has("other");

function numberLines(lines, width) {
  const labelled = lines.filter((line) => LABELLED_ELSEWHERE(line.kinds));
  const numberLabels = lines.filter((line) => line.kinds.has("number") && !LABELLED_ELSEWHERE(line.kinds));
  const candidates = lines.filter((line) => {
    const digits = digitCount(line.text);
    if (digits < 6) return false;
    if (line.kinds.has("number") && !LABELLED_ELSEWHERE(line.kinds)) return true;
    if (letterCount(line.text.replace(/^[A-Za-z]{1,2}(?=\s*\d)/, "")) > 1) return false;
    if (datesIn(westernDigits(line.text)).length) return false;
    return !labelled.some((label) => rowOverlap(label, line) >= 0.5 && Math.abs(label.x0 - line.x1) < width * 0.35);
  });
  const score = (line) => (numberLabels.some((label) => rowOverlap(label, line) >= 0.4) ? 1000 : 0) + digitCount(line.text) * 10 + (line.y1 - line.y0) / 10;
  candidates.sort((a, b) => score(b) - score(a));
  const merged = [];
  for (const line of candidates) {
    const same = merged.find((box) => rowOverlap(box, line) >= 0.5 && Math.min(box.x1, line.x1) > Math.max(box.x0, line.x0));
    if (same) Object.assign(same, union([same, line]));
    else merged.push({ x0: line.x0, y0: line.y0, x1: line.x1, y1: line.y1 });
  }
  return merged.slice(0, 2);
}

async function readNumber(variants, lines, context) {
  const { width, documentType, country, exclude } = context;
  const lengths = numberLengths(country, documentType);
  const valid = (digits) => (lengths ? lengths.includes(digits.length) : digits.length >= 6 && digits.length <= 20) && !exclude.has(digits);
  const found = numberLines(lines, width);
  if (!found.length) return { status: "not_found", reason: "no line of digits was found on the photo" };
  let longest = 0;
  for (const box of found) {
    const h = box.y1 - box.y0;
    const words = lines.filter((line) => rowOverlap(line, box) >= 0.5 && letterCount(line.text) >= 3 && digitCount(line.text) < 3);
    let minX = -Infinity;
    let maxX = Infinity;
    for (const word of words) {
      if (word.x1 <= box.x0 + h * 0.2) minX = Math.max(minX, word.x1);
      if (word.x0 >= box.x1 - h * 0.2) maxX = Math.min(maxX, word.x0);
    }
    const crops = [];
    for (const pad of PADDING) for (const left of NUMBER_LEFT) for (const right of NUMBER_RIGHT) {
      crops.push({ x0: Math.max(minX, box.x0 - h * left), x1: Math.min(maxX, box.x1 + h * right), y0: box.y0 - h * pad, y1: box.y1 + h * pad });
    }
    const candidatesOf = (readings) => readings.filter((r) => r.confidence >= 0.6 && valid(r.digits)).map((r) => ({ value: r.digits, confidence: r.confidence }));
    const enough = (readings) => {
      const early = decide(candidatesOf(readings), readings.length);
      return Boolean(early && early.sure && early.votes >= 16 && early.competing === 0);
    };
    const readings = await readGrid(variants, crops, context, "documentNumber", enough);
    longest = Math.max(longest, ...readings.map((r) => r.digits.length));
    const decision = decide(candidatesOf(readings), readings.length);
    if (!decision) continue;
    return {
      value: decision.value,
      status: decision.sure ? "extracted" : "needs_confirmation",
      confidence: decision.confidence,
      reason: decision.sure ? summary(decision) : `${summary(decision)}: check every digit`,
      box,
      votes: decision.votes,
      readings: decision.total,
      positions: decision.positions,
    };
  }
  return {
    status: "unreadable",
    reason: lengths
      ? `the number's line was found, but no reading had the ${lengths.join(" or ")} digits this card uses (at most ${longest} were read)`
      : "the number's line was found, but it could not be read reliably",
    box: found[0],
  };
}

const BIRTH_LABEL = (kinds) => kinds.has("birth") && !kinds.has("other");

export function datesOfReading(reading) {
  const withSeparators = datesIn(westernDigits(reading.text));
  if (withSeparators.length) return withSeparators;
  const digits = reading.digits;
  if (digits.length !== 8) return [];
  const iso = (y, m, d) => {
    const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
    return Number(y) >= 1000 && date.getUTCFullYear() === Number(y) && date.getUTCMonth() === Number(m) - 1 && date.getUTCDate() === Number(d) ? `${y}-${m}-${d}` : null;
  };
  return [...new Set([iso(digits.slice(0, 4), digits.slice(4, 6), digits.slice(6)), iso(digits.slice(4), digits.slice(2, 4), digits.slice(0, 2))].filter(Boolean))];
}

async function readBirthDate(variants, lines, context) {
  const labels = lines.filter((line) => BIRTH_LABEL(line.kinds));
  if (!labels.length) return { status: "not_found", reason: "no date-of-birth label was found" };
  const today = new Date().toISOString().slice(0, 10);
  const oldest = `${Number(today.slice(0, 4)) - 120}${today.slice(4)}`;
  let partial = 0;
  for (const label of labels.slice(0, 2)) {
    const w = label.x1 - label.x0;
    const h = label.y1 - label.y0;
    const arabic = /[؀-ۿ]/.test(label.text.replace(/[٠-٩۰-۹]/g, ""));
    const letters = (label.chars || []).filter((c) => /\p{L}/u.test(c.char));
    const crops = [];
    for (const extent of DATE_EXTENT) for (const pad of PADDING) {
      const y0 = label.y0 - h * pad;
      const y1 = label.y1 + h * pad;
      if (arabic) {
        const labelStart = letters.length ? label.x0 + Math.min(...letters.map((c) => c.x)) * w - h * 0.2 : label.x1 - w * 0.5;
        crops.push({ x0: label.x0 - w * extent, x1: labelStart, y0, y1 });
      } else {
        const labelEnd = letters.length ? label.x0 + Math.max(...letters.map((c) => c.x)) * w + h * 0.2 : label.x0 + w * 0.5;
        crops.push({ x0: labelEnd, x1: label.x1 + w * extent, y0, y1 });
      }
    }
    const labelEdge = arabic ? (letters.length ? label.x0 + Math.min(...letters.map((c) => c.x)) * w : label.x0) : (letters.length ? label.x0 + Math.max(...letters.map((c) => c.x)) * w : label.x1);
    for (const line of lines) {
      if (line === label || rowOverlap(line, label) < 0.5 || digitCount(line.text) < 4 || letterCount(line.text) > 2) continue;
      const lh = line.y1 - line.y0;
      if (arabic ? line.x1 > labelEdge + h : line.x0 < labelEdge - h) continue;
      for (const outer of [0.3, 1, 2]) for (const pad of PADDING) {
        crops.push(arabic
          ? { x0: line.x0 - lh * outer, x1: Math.min(labelEdge, line.x1 + lh * 0.3), y0: line.y0 - lh * pad, y1: line.y1 + lh * pad }
          : { x0: Math.max(labelEdge, line.x0 - lh * 0.3), x1: line.x1 + lh * outer, y0: line.y0 - lh * pad, y1: line.y1 + lh * pad });
      }
    }
    const candidatesOf = (readings) => {
      const list = [];
      for (const reading of readings) {
        if (reading.confidence < 0.6) continue;
        partial = Math.max(partial, reading.digits.length);
        const possible = datesOfReading(reading).filter((date) => date >= oldest && date <= today);
        if (possible.length) list.push({ value: possible[0], confidence: reading.confidence, flag: possible.length > 1 });
      }
      return list;
    };
    const enough = (readings) => {
      const early = decide(candidatesOf(readings), readings.length);
      return Boolean(early && early.sure && !early.flagged && early.votes >= 12 && early.competing === 0);
    };
    const readings = await readGrid(variants, crops.filter((crop) => crop.x1 - crop.x0 >= h), context, "dateOfBirth", enough);
    const decision = decide(candidatesOf(readings), readings.length);
    if (!decision) continue;
    const sure = decision.sure && !decision.flagged;
    return {
      value: decision.value,
      status: sure ? "extracted" : "needs_confirmation",
      confidence: decision.confidence,
      reason: decision.flagged ? "the day and the month could be either way round: check them" : sure ? summary(decision) : `${summary(decision)}: check it`,
      box: label,
      votes: decision.votes,
      readings: decision.total,
    };
  }
  return {
    status: "unreadable",
    reason: partial ? `the date's label was found, but no complete, possible date could be read (at most ${partial} digits)` : "the date's label was found, but its value could not be read",
  };
}

export async function readFieldRegions(image, { baseLines = [], need = [], documentType, country, budgetMs = DEFAULT_BUDGET_MS }) {
  const started = Date.now();
  const attempts = [];
  const fields = {};
  if (!need.length) return { fields, attempts, ms: 0, lines: 0 };
  const { width, height } = await sharp(image).metadata();

  const lines = baseLines.filter((line) => !line.alternate).map((line) => ({ ...line, kinds: lineKinds(line.text) }));
  {
    const longSide = Math.max(width, height);
    const side = Math.max(DETECT_SIDE, Math.min(longSide, MAX_DETECT_SIDE));
    const t = Date.now();
    const { lines: found } = await readText(image, { maxSide: side, upscale: longSide < DETECT_SIDE });
    lines.push(...found.filter((line) => !line.alternate).map((line) => ({ ...line, kinds: lineKinds(line.text) })));
    attempts.push({ field: "all", step: `text detection at ${Math.min(side, Math.max(longSide, DETECT_SIDE))}px`, ms: Date.now() - t, shape: `${found.length} lines` });
  }
  const variants = await variantsOf(image);
  const context = { width, height, attempts, documentType, country, exclude: new Set() };

  if (need.includes("dateOfBirth")) {
    fields.dateOfBirth = await readBirthDate(variants, lines, context);
    if (fields.dateOfBirth.value) {
      const [y, m, d] = fields.dateOfBirth.value.split("-");
      for (const digits of [y + m + d, d + m + y, m + d + y]) context.exclude.add(digits);
    }
  }
  if (need.includes("documentNumber") && Date.now() - started < budgetMs) {
    fields.documentNumber = await readNumber(variants, lines, context);
  }
  for (const field of need) if (!fields[field]) fields[field] = { status: "unreadable", reason: "not tried: the time limit for the retries was reached" };

  const normal = (box) => box && { x0: +(box.x0 / width).toFixed(3), y0: +(box.y0 / height).toFixed(3), x1: +(box.x1 / width).toFixed(3), y1: +(box.y1 / height).toFixed(3) };
  for (const field of Object.values(fields)) {
    field.region = normal(field.box);
    delete field.box;
  }
  return { fields, attempts, ms: Date.now() - started, lines: lines.length };
}

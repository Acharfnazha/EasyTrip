import fs from "fs";
import path from "path";
import sharp from "sharp";
import * as ort from "onnxruntime-node";
import rootDir from "../path.js";

export const MODEL_DIR = path.join(rootDir, "ml-models");
const FILES = {
  det: "ppocrv5_det_mobile.onnx",
  ar: "ppocrv5_arabic_rec_mobile.onnx",
  arDict: "ppocrv5_arabic_dict.txt",
  en: "ppocrv5_en_rec_mobile.onnx",
  enDict: "ppocrv5_en_dict.txt",
};

const DET_MAX_SIDE = 1280;
const DET_THRESHOLD = 0.3;
const BOX_THRESHOLD = 0.5;
const UNCLIP_RATIO = 1.6;
const REC_HEIGHT = 48;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];
const ARABIC = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/;
const ARABIC_LETTERS = /[ء-يٱ-ۓﭐ-﷿ﹰ-﻿]/;

export function paddleAvailable() {
  return Object.values(FILES).every((file) => fs.existsSync(path.join(MODEL_DIR, file)));
}

let loading = null;
function load() {
  if (!loading) {
    const options = { logSeverityLevel: 3, intraOpNumThreads: 4, graphOptimizationLevel: "all" };
    const dict = (file) => ["blank", ...fs.readFileSync(path.join(MODEL_DIR, file), "utf8").split(/\r?\n/).filter((line, i, all) => line !== "" || i < all.length - 1), " "];
    loading = Promise.all([
      ort.InferenceSession.create(path.join(MODEL_DIR, FILES.det), options),
      ort.InferenceSession.create(path.join(MODEL_DIR, FILES.ar), options),
      ort.InferenceSession.create(path.join(MODEL_DIR, FILES.en), options),
    ]).then(([det, ar, en]) => ({ det, ar, en, arDict: dict(FILES.arDict), enDict: dict(FILES.enDict) }))
      .catch((error) => {
        loading = null;
        throw error;
      });
  }
  return loading;
}

async function detect(models, image, options = {}) {
  const meta = await sharp(image).metadata();
  const maxSide = options.maxSide || DET_MAX_SIDE;
  const scale = options.upscale ? maxSide / Math.max(meta.width, meta.height) : Math.min(1, maxSide / Math.max(meta.width, meta.height));
  const DET_T = options.detThreshold ?? DET_THRESHOLD;
  const BOX_T = options.boxThreshold ?? BOX_THRESHOLD;
  const rw = Math.max(32, Math.round((meta.width * scale) / 32) * 32);
  const rh = Math.max(32, Math.round((meta.height * scale) / 32) * 32);
  const { data } = await sharp(image).removeAlpha().resize(rw, rh, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  const plane = rw * rh;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    input[i] = (data[i * 3 + 2] / 255 - MEAN[0]) / STD[0];
    input[plane + i] = (data[i * 3 + 1] / 255 - MEAN[1]) / STD[1];
    input[2 * plane + i] = (data[i * 3] / 255 - MEAN[2]) / STD[2];
  }
  const output = await models.det.run({ [models.det.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, rh, rw]) });
  const prob = output[models.det.outputNames[0]].data;

  const seen = new Uint8Array(plane);
  const boxes = [];
  const stack = [];
  const sx = rw / meta.width;
  const sy = rh / meta.height;
  for (let start = 0; start < plane; start++) {
    if (seen[start] || prob[start] <= DET_T) continue;
    let x0 = rw, y0 = rh, x1 = 0, y1 = 0, sum = 0, count = 0;
    let mx = 0, my = 0, mxx = 0, myy = 0, mxy = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const index = stack.pop();
      const x = index % rw;
      const y = (index - x) / rw;
      sum += prob[index];
      count++;
      const ox = x / sx;
      const oy = y / sy;
      mx += ox; my += oy; mxx += ox * ox; myy += oy * oy; mxy += ox * oy;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (const next of [index - 1, index + 1, index - rw, index + rw]) {
        if (next < 0 || next >= plane || seen[next] || prob[next] <= DET_T) continue;
        if ((next === index - 1 && x === 0) || (next === index + 1 && x === rw - 1)) continue;
        seen[next] = 1;
        stack.push(next);
      }
    }
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    const score = sum / count;
    if (score < BOX_T || Math.min(w, h) < 3) continue;
    const d = (w * h * UNCLIP_RATIO) / (2 * (w + h));
    const cx = mx / count, cy = my / count;
    const vxx = mxx / count - cx * cx, vyy = myy / count - cy * cy, vxy = mxy / count - cx * cy;
    const spread = Math.sqrt(((vxx - vyy) / 2) ** 2 + vxy ** 2);
    const major = (vxx + vyy) / 2 + spread;
    const minor = Math.max(1e-6, (vxx + vyy) / 2 - spread);
    boxes.push({
      x0: Math.max(0, (x0 - d) / sx),
      y0: Math.max(0, (y0 - d) / sy),
      x1: Math.min(meta.width, (x1 + 1 + d) / sx),
      y1: Math.min(meta.height, (y1 + 1 + d) / sy),
      score,
      angle: (0.5 * Math.atan2(2 * vxy, vxx - vyy) * 180) / Math.PI,
      elongation: Math.sqrt(major / minor),
      area: count,
    });
  }
  return { boxes, width: meta.width, height: meta.height };
}

export async function textAngle(image) {
  const models = await load();
  const { boxes } = await detect(models, image, {});
  const lines = boxes.filter((box) => box.elongation >= 4 && Math.abs(box.angle) <= 15 && box.area >= 60)
    .sort((a, b) => a.angle - b.angle);
  if (lines.length < 3) return { angle: 0, lines: lines.length, spread: null };
  const total = lines.reduce((sum, box) => sum + box.area, 0);
  let acc = 0;
  let median = 0;
  for (const box of lines) {
    acc += box.area;
    if (acc >= total / 2) { median = box.angle; break; }
  }
  const agreeing = lines.filter((box) => Math.abs(box.angle - median) <= 1.5);
  const weight = agreeing.reduce((sum, box) => sum + box.area, 0);
  const angle = agreeing.reduce((sum, box) => sum + box.area * box.angle, 0) / weight;
  const spread = agreeing.reduce((sum, box) => sum + box.area * Math.abs(box.angle - angle), 0) / weight;
  if (agreeing.length < 3) return { angle: 0, lines: agreeing.length, spread: null };
  return { angle: Math.round(angle * 10) / 10, lines: agreeing.length, spread: Math.round(spread * 100) / 100 };
}

export function reverseArabic(text) {
  const pieces = [];
  let run = "";
  const close = () => {
    if (!run) return;
    const [, lead, core, trail] = run.match(/^(\s*)(.*?)(\s*)$/s);
    if (lead) pieces.push(lead);
    if (core) pieces.push(core);
    if (trail) pieces.push(trail);
    run = "";
  };
  for (const char of text) {
    if (/[a-zA-Z0-9٠-٩۰-۹ :*./%+-]/.test(char)) {
      run += char;
    } else {
      close();
      pieces.push(char);
    }
  }
  close();
  return pieces.reverse().join("");
}

async function recognizeCrop(session, dict, crop, rtl, allowed = null) {
  const meta = await sharp(crop).metadata();
  const width = Math.max(16, Math.min(1600, Math.round((REC_HEIGHT * meta.width) / meta.height)));
  const { data } = await sharp(crop).removeAlpha().resize(width, REC_HEIGHT, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  const plane = width * REC_HEIGHT;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    input[i] = (data[i * 3 + 2] / 255 - 0.5) / 0.5;
    input[plane + i] = (data[i * 3 + 1] / 255 - 0.5) / 0.5;
    input[2 * plane + i] = (data[i * 3] / 255 - 0.5) / 0.5;
  }
  const output = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, REC_HEIGHT, width]) });
  const tensor = output[session.outputNames[0]];
  const [, steps, classes] = tensor.dims;
  const probs = tensor.data;
  let text = "";
  let previous = -1;
  const confidences = [];
  const chars = [];
  for (let t = 0; t < steps; t++) {
    let best = 0;
    let bestP = -1;
    for (let c = 0; c < classes; c++) {
      const p = probs[t * classes + c];
      if (p > bestP) { bestP = p; best = c; }
    }
    if (allowed && best !== 0 && !allowed.has(dict[best])) {
      best = 0;
      bestP = -1;
      for (let c = 1; c < classes; c++) {
        if (!allowed.has(dict[c])) continue;
        const p = probs[t * classes + c];
        if (p > bestP) { bestP = p; best = c; }
      }
      if (best === 0) bestP = 0;
    }
    if (best !== 0 && best !== previous) {
      text += dict[best] ?? "";
      confidences.push(bestP);
      chars.push({ char: dict[best] ?? "", x: (t + 0.5) / steps, p: bestP });
    }
    previous = best;
  }
  const confidence = confidences.length ? confidences.reduce((a, b) => a + b, 0) / confidences.length : 0;
  const minConfidence = confidences.length ? Math.min(...confidences) : 0;
  return { text: (rtl && ARABIC.test(text) ? reverseArabic(text) : text).replace(/\s+/g, " ").trim(), confidence, minConfidence, chars };
}

export async function recognizeLine(crop, model = "ar", allowed = null) {
  const models = await load();
  return model === "en" ? recognizeCrop(models.en, models.enDict, crop, false, allowed) : recognizeCrop(models.ar, models.arDict, crop, true, allowed);
}

export const DIGIT_CHARS = new Set([..."0123456789٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "/", "-", ".", " "]);

export async function readText(image, options = {}) {
  const models = await load();
  const { boxes, width, height } = await detect(models, image, options);
  const lines = [];
  for (const box of boxes) {
    const left = Math.floor(box.x0);
    const top = Math.floor(box.y0);
    const w = Math.max(1, Math.min(width - left, Math.ceil(box.x1 - box.x0)));
    const h = Math.max(1, Math.min(height - top, Math.ceil(box.y1 - box.y0)));
    if (h < 6 || w < 4) continue;
    const crop = await sharp(image).extract({ left, top, width: w, height: h }).png().toBuffer();
    let reading = await recognizeCrop(models.ar, models.arDict, crop, true);
    let script = "arabic";
    const hasArabic = ARABIC_LETTERS.test(reading.text);
    if (!hasArabic) {
      const english = await recognizeCrop(models.en, models.enDict, crop, false);
      if (english.confidence >= reading.confidence) {
        reading = english;
        script = "latin";
      }
    }
    if (!reading.text) continue;
    lines.push({ text: reading.text, confidence: reading.confidence, x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1, script, chars: reading.chars });
    if (hasArabic && /[A-Za-z]{2}/.test(reading.text)) {
      const english = await recognizeCrop(models.en, models.enDict, crop, false);
      if (english.text && english.confidence >= 0.6) {
        lines.push({ text: english.text, confidence: english.confidence, x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1, script: "latin", alternate: true });
      }
    }
  }
  lines.sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2 || a.x0 - b.x0);
  return { lines, width, height };
}

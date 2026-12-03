import fs from "fs";
import path from "path";
import sharp from "sharp";
import * as ort from "onnxruntime-node";
import { MODEL_DIR } from "../ocr/paddle.js";

const YUNET = path.join(MODEL_DIR, "face_detection_yunet_2023mar.onnx");
const SFACE = path.join(MODEL_DIR, "face_recognition_sface_2021dec.onnx");
const INPUT = 640;
const SCORE_THRESHOLD = 0.7;
const NMS_THRESHOLD = 0.3;
export const MATCH_THRESHOLD = 0.363;
const TEMPLATE = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];

export function faceModelsAvailable() {
  return fs.existsSync(YUNET) && fs.existsSync(SFACE);
}

let loading = null;
function load() {
  if (!loading) {
    const options = { logSeverityLevel: 3, intraOpNumThreads: 4 };
    loading = Promise.all([ort.InferenceSession.create(YUNET, options), ort.InferenceSession.create(SFACE, options)])
      .then(([detector, recognizer]) => ({ detector, recognizer }))
      .catch((error) => {
        loading = null;
        throw error;
      });
  }
  return loading;
}

async function rgb(image) {
  const { data, info } = await sharp(image).rotate().removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

function iou(a, b) {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  return inter / (a.w * a.h + b.w * b.h - inter);
}

export async function detectFaces(image) {
  const { detector } = await load();
  const meta = await sharp(image).rotate().metadata();
  const width = meta.autoOrient ? meta.autoOrient.width : meta.width;
  const height = meta.autoOrient ? meta.autoOrient.height : meta.height;
  const scale = Math.min(INPUT / width, INPUT / height);
  const rw = Math.max(1, Math.round(width * scale));
  const rh = Math.max(1, Math.round(height * scale));
  const { data } = await sharp(image).rotate().removeAlpha().resize(rw, rh, { fit: "fill" })
    .extend({ right: INPUT - rw, bottom: INPUT - rh, background: { r: 0, g: 0, b: 0 } })
    .raw().toBuffer({ resolveWithObject: true });
  const plane = INPUT * INPUT;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    input[i] = data[i * 3 + 2];
    input[plane + i] = data[i * 3 + 1];
    input[2 * plane + i] = data[i * 3];
  }
  const out = await detector.run({ input: new ort.Tensor("float32", input, [1, 3, INPUT, INPUT]) });
  const faces = [];
  for (const stride of [8, 16, 32]) {
    const cols = INPUT / stride;
    const cls = out[`cls_${stride}`].data;
    const obj = out[`obj_${stride}`].data;
    const bbox = out[`bbox_${stride}`].data;
    const kps = out[`kps_${stride}`].data;
    for (let idx = 0; idx < cls.length; idx++) {
      const score = Math.sqrt(Math.min(Math.max(cls[idx], 0), 1) * Math.min(Math.max(obj[idx], 0), 1));
      if (score < SCORE_THRESHOLD) continue;
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const cx = (c + bbox[idx * 4]) * stride;
      const cy = (r + bbox[idx * 4 + 1]) * stride;
      const w = Math.exp(bbox[idx * 4 + 2]) * stride;
      const h = Math.exp(bbox[idx * 4 + 3]) * stride;
      const landmarks = [];
      for (let n = 0; n < 5; n++) landmarks.push([((kps[idx * 10 + 2 * n] + c) * stride) / scale, ((kps[idx * 10 + 2 * n + 1] + r) * stride) / scale]);
      faces.push({ x: (cx - w / 2) / scale, y: (cy - h / 2) / scale, w: w / scale, h: h / scale, score, landmarks });
    }
  }
  faces.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const face of faces) if (kept.every((other) => iou(face, other) < NMS_THRESHOLD)) kept.push(face);
  return kept.sort((a, b) => b.w * b.h - a.w * a.h);
}

function similarity(src) {
  const n = src.length;
  const sm = [0, 0];
  const dm = [0, 0];
  for (let i = 0; i < n; i++) {
    sm[0] += src[i][0] / n; sm[1] += src[i][1] / n;
    dm[0] += TEMPLATE[i][0] / n; dm[1] += TEMPLATE[i][1] / n;
  }
  let num1 = 0;
  let num2 = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const sx = src[i][0] - sm[0];
    const sy = src[i][1] - sm[1];
    const dx = TEMPLATE[i][0] - dm[0];
    const dy = TEMPLATE[i][1] - dm[1];
    num1 += sx * dx + sy * dy;
    num2 += sx * dy - sy * dx;
    den += sx * sx + sy * sy;
  }
  const a = num1 / den;
  const b = num2 / den;
  return { a, b, tx: dm[0] - (a * sm[0] - b * sm[1]), ty: dm[1] - (b * sm[0] + a * sm[1]) };
}

function alignedTensor(pixels, face) {
  const { a, b, tx, ty } = similarity(face.landmarks);
  const det = a * a + b * b;
  const size = 112;
  const plane = size * size;
  const input = new Float32Array(3 * plane);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x - tx;
      const v = y - ty;
      const sx = (a * u + b * v) / det;
      const sy = (-b * u + a * v) / det;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      for (let ch = 0; ch < 3; ch++) {
        const at = (xx, yy) => (xx < 0 || yy < 0 || xx >= pixels.width || yy >= pixels.height ? 0 : pixels.data[(yy * pixels.width + xx) * 3 + ch]);
        const value = at(x0, y0) * (1 - fx) * (1 - fy) + at(x0 + 1, y0) * fx * (1 - fy) + at(x0, y0 + 1) * (1 - fx) * fy + at(x0 + 1, y0 + 1) * fx * fy;
        input[ch * plane + y * size + x] = value;
      }
    }
  }
  return input;
}

export async function embed(image, face) {
  const { recognizer } = await load();
  const pixels = await rgb(image);
  const out = await recognizer.run({ data: new ort.Tensor("float32", alignedTensor(pixels, face), [1, 3, 112, 112]) });
  const vector = Array.from(out[recognizer.outputNames[0]].data);
  const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vector.map((v) => v / norm);
}

export function cosine(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return Math.round(sum * 1000) / 1000;
}

export function yaw(face) {
  const [rightEye, leftEye, nose] = face.landmarks;
  const mid = (rightEye[0] + leftEye[0]) / 2;
  const eyes = Math.hypot(leftEye[0] - rightEye[0], leftEye[1] - rightEye[1]) || 1;
  return (nose[0] - mid) / eyes;
}

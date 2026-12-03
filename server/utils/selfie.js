import crypto from "crypto";
import path from "path";
import rootDir from "./path.js";
import { encrypt, decrypt } from "./secrets.js";
import { createStore } from "./storage.js";

const PURPOSE = "identity-files";
const TYPES = { ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

export const SELFIES_DIR = path.join(rootDir, "private", "selfies");
const selfies = createStore("selfies", SELFIES_DIR);

export const LIVENESS_STEPS = ["straight", "left", "right", "closer"];

const EXTENSIONS = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };

function fileName(name, frame) {
  const file = path.basename(name);
  if (!frame) return file;
  const extension = path.extname(file);
  return path.basename(file, extension) + "-" + frame + extension;
}

export function selfiePath(name, frame) {
  return path.join(SELFIES_DIR, fileName(name, frame));
}

export async function saveSelfie(photos) {
  const extension = EXTENSIONS[photos.selfie.mimetype];
  const name = crypto.randomBytes(16).toString("hex") + extension;
  const written = [];
  try {
    for (const frame of [null, ...LIVENESS_STEPS]) {
      const photo = frame ? photos[frame] : photos.selfie;
      if (!photo) continue;
      const file = fileName(name, frame);
      await selfies.write(file, encrypt(photo.buffer, PURPOSE), { privateFile: true });
      written.push(file);
    }
  } catch (error) {
    written.forEach((file) => selfies.remove(file).catch(() => {}));
    throw error;
  }
  return name;
}

export async function readSelfie(name, frame) {
  const file = fileName(name, frame);
  const stored = await selfies.read(file);
  if (!stored) return null;
  return { buffer: decrypt(stored, PURPOSE), type: TYPES[path.extname(file)] || "application/octet-stream" };
}

export function deleteSelfie(name) {
  if (!name) return;
  for (const frame of [null, ...LIVENESS_STEPS]) {
    selfies.remove(fileName(name, frame)).catch((error) => {
      console.error(`A selfie could not be deleted (${error.code}).`);
    });
  }
}

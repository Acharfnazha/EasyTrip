import crypto from "crypto";
import fs from "fs";
import path from "path";
import rootDir from "./path.js";
import { encrypt, decrypt } from "./secrets.js";

const PURPOSE = "identity-files";
const TYPES = { ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

export const SELFIES_DIR = path.join(rootDir, "private", "selfies");
fs.mkdirSync(SELFIES_DIR, { recursive: true });

export const LIVENESS_STEPS = ["straight", "left", "right", "closer"];

const EXTENSIONS = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };

export function selfiePath(name, frame) {
  const file = path.basename(name);
  if (!frame) return path.join(SELFIES_DIR, file);
  const extension = path.extname(file);
  return path.join(SELFIES_DIR, path.basename(file, extension) + "-" + frame + extension);
}

export async function saveSelfie(photos) {
  const extension = EXTENSIONS[photos.selfie.mimetype];
  const name = crypto.randomBytes(16).toString("hex") + extension;
  const written = [];
  try {
    for (const frame of [null, ...LIVENESS_STEPS]) {
      const photo = frame ? photos[frame] : photos.selfie;
      if (!photo) continue;
      const file = selfiePath(name, frame);
      await fs.promises.writeFile(file, encrypt(photo.buffer, PURPOSE), { flag: "wx", mode: 0o600 });
      written.push(file);
    }
  } catch (error) {
    written.forEach((file) => fs.rm(file, { force: true }, () => {}));
    throw error;
  }
  return name;
}

export async function readSelfie(name, frame) {
  const file = selfiePath(name, frame);
  try {
    return { buffer: decrypt(await fs.promises.readFile(file), PURPOSE), type: TYPES[path.extname(file)] || "application/octet-stream" };
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export function deleteSelfie(name) {
  if (!name) return;
  for (const frame of [null, ...LIVENESS_STEPS]) {
    fs.unlink(selfiePath(name, frame), (error) => {
      if (error && error.code !== "ENOENT") console.error(`A selfie could not be deleted (${error.code}).`);
    });
  }
}

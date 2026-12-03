import fs from "fs";
import path from "path";
import sharp from "sharp";
import rootDir from "./path.js";
import { createStore } from "./storage.js";

export const UPLOADS_DIR = path.join(rootDir, "public", "assets", "images", "uploads");
export const UPLOADS_URL = "assets/images/uploads/";

const MAX_PIXELS = 50_000_000;
const MAX_ASPECT_RATIO = 5;

// The stay photos uploaded by the admin and the providers.
export const uploads = createStore("uploads", UPLOADS_DIR);

const CONTENT_TYPES = { ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

export function deleteUploadedImage(imagePath) {
  if (!imagePath || !imagePath.startsWith(UPLOADS_URL)) return;
  uploads.remove(path.basename(imagePath)).catch((error) => console.error(error));
}

// Sends an uploaded stay photo that is kept in the database (on disk, express.static sends it).
export async function sendUploadedImage(req, res, next) {
  const name = path.basename(req.params.name || "");
  const type = CONTENT_TYPES[path.extname(name).toLowerCase()];
  if (!type) return next();
  try {
    const buffer = await uploads.read(name);
    if (!buffer) return next();
    res.set("Content-Type", type);
    res.set("Cache-Control", "public, max-age=31536000, immutable");
    res.send(buffer);
  } catch (error) {
    next(error);
  }
}

export function imageTypeFromBytes(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.toString("hex", 0, 8) === "89504e470d0a1a0a") return "image/png";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

export async function readImageType(filePath) {
  const handle = await fs.promises.open(filePath, "r");
  const bytes = Buffer.alloc(12);
  try {
    await handle.read(bytes, 0, 12, 0);
  } finally {
    await handle.close();
  }
  return imageTypeFromBytes(bytes);
}

export async function photoShapeProblem(buffer) {
  try {
    const { width, height } = await sharp(buffer).metadata();
    if (!width || !height) return "This photo can't be opened. Take a new photo and try again.";
    if (width * height > MAX_PIXELS) return "This photo is too large. Use a photo of 50 megapixels or less.";
    if (Math.max(width, height) / Math.min(width, height) > MAX_ASPECT_RATIO) return "This photo is too long and narrow. Take a new photo.";
    return null;
  } catch {
    return "This photo can't be opened. Take a new photo and try again.";
  }
}

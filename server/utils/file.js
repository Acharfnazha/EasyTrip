import fs from "fs";
import path from "path";
import rootDir from "./path.js";

export const UPLOADS_DIR = path.join(rootDir, "public", "assets", "images", "uploads");
export const UPLOADS_URL = "assets/images/uploads/";

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

export function deleteUploadedImage(imagePath) {
  if (!imagePath || !imagePath.startsWith(UPLOADS_URL)) return;
  const file = path.join(UPLOADS_DIR, path.basename(imagePath));
  fs.unlink(file, (error) => {
    if (error && error.code !== "ENOENT") console.error(error);
  });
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

import crypto from "crypto";
import fs from "fs";
import path from "path";
import rootDir from "./path.js";
import { encrypt, decrypt } from "./secrets.js";

const PURPOSE = "identity-files";

export const DOCUMENTS_DIR = path.join(rootDir, "private", "documents");
fs.mkdirSync(DOCUMENTS_DIR, { recursive: true });

const EXTENSIONS = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };
const SCAN_PREFIX = "scan-";
const SCAN_KEEP_MINUTES = 60;

export function documentPhotoPath(name) {
  return path.join(DOCUMENTS_DIR, path.basename(name));
}

export async function saveScanPhoto(buffer, mimetype) {
  const name = SCAN_PREFIX + crypto.randomBytes(16).toString("hex") + EXTENSIONS[mimetype];
  await fs.promises.writeFile(documentPhotoPath(name), encrypt(buffer, PURPOSE), { flag: "wx", mode: 0o600 });
  return name;
}

const TYPES = { ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

export async function readDocumentPhoto(name) {
  try {
    const stored = await fs.promises.readFile(documentPhotoPath(name));
    return { buffer: decrypt(stored, PURPOSE), type: TYPES[path.extname(name)] || "application/octet-stream" };
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export async function deleteUnusedOlderThan(days, keep) {
  const limit = Date.now() - days * 24 * 3600 * 1000;
  const names = await fs.promises.readdir(DOCUMENTS_DIR).catch(() => []);
  let deleted = 0;
  for (const name of names) {
    if (keep.has(name)) continue;
    const stats = await fs.promises.stat(documentPhotoPath(name)).catch(() => null);
    if (stats && stats.mtimeMs < limit) {
      deleteDocumentPhoto(name);
      deleted++;
    }
  }
  return deleted;
}

export async function keepScanPhoto(scanName) {
  if (!scanName || !path.basename(scanName).startsWith(SCAN_PREFIX)) return null;
  const name = path.basename(scanName).slice(SCAN_PREFIX.length);
  try {
    await fs.promises.rename(documentPhotoPath(scanName), documentPhotoPath(name));
    return name;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export function deleteDocumentPhoto(name) {
  if (!name) return;
  fs.unlink(documentPhotoPath(name), (error) => {
    if (error && error.code !== "ENOENT") console.error(`A document photo could not be deleted (${error.code}).`);
  });
}

export function deleteOldScanPhotos() {
  const limit = Date.now() - SCAN_KEEP_MINUTES * 60 * 1000;
  fs.readdir(DOCUMENTS_DIR, (error, names) => {
    if (error) return;
    for (const name of names) {
      if (!name.startsWith(SCAN_PREFIX)) continue;
      fs.stat(documentPhotoPath(name), (statError, stats) => {
        if (!statError && stats.mtimeMs < limit) deleteDocumentPhoto(name);
      });
    }
  });
}

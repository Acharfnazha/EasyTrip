import crypto from "crypto";
import path from "path";
import rootDir from "./path.js";
import { encrypt, decrypt } from "./secrets.js";
import { createStore } from "./storage.js";

const PURPOSE = "identity-files";

export const DOCUMENTS_DIR = path.join(rootDir, "private", "documents");
const documents = createStore("documents", DOCUMENTS_DIR);

const EXTENSIONS = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };
const SCAN_PREFIX = "scan-";
const SCAN_KEEP_MINUTES = 60;

export function documentPhotoPath(name) {
  return path.join(DOCUMENTS_DIR, path.basename(name));
}

export async function saveScanPhoto(buffer, mimetype) {
  const name = SCAN_PREFIX + crypto.randomBytes(16).toString("hex") + EXTENSIONS[mimetype];
  await documents.write(name, encrypt(buffer, PURPOSE), { privateFile: true });
  return name;
}

const TYPES = { ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

export async function readDocumentPhoto(name) {
  const stored = await documents.read(name);
  if (!stored) return null;
  return { buffer: decrypt(stored, PURPOSE), type: TYPES[path.extname(name)] || "application/octet-stream" };
}

export async function deleteUnusedOlderThan(days, keep) {
  const limit = days * 24 * 3600 * 1000;
  let deleted = 0;
  for (const file of await documents.list()) {
    if (keep.has(file.name)) continue;
    if (file.ageMs > limit) {
      deleteDocumentPhoto(file.name);
      deleted++;
    }
  }
  return deleted;
}

export async function keepScanPhoto(scanName) {
  if (!scanName || !path.basename(scanName).startsWith(SCAN_PREFIX)) return null;
  const name = path.basename(scanName).slice(SCAN_PREFIX.length);
  return (await documents.rename(scanName, name)) ? name : null;
}

export function deleteDocumentPhoto(name) {
  if (!name) return;
  documents.remove(name).catch((error) => {
    console.error(`A document photo could not be deleted (${error.code}).`);
  });
}

export function deleteOldScanPhotos() {
  const limit = SCAN_KEEP_MINUTES * 60 * 1000;
  documents.list().then((files) => {
    for (const file of files) {
      if (file.name.startsWith(SCAN_PREFIX) && file.ageMs > limit) deleteDocumentPhoto(file.name);
    }
  }).catch(() => {});
}

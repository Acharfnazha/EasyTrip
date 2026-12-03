import crypto from "crypto";
import config from "../config.js";

const MASTER = (() => {
  const hex = (process.env.DATA_ENCRYPTION_KEY || "").trim();
  if (/^[0-9a-fA-F]{64}$/.test(hex)) return Buffer.from(hex, "hex");
  if (hex) console.warn("DATA_ENCRYPTION_KEY must be 64 hex characters. SESSION_SECRET is used instead.");
  else if (config.isProduction) console.warn("DATA_ENCRYPTION_KEY is not set: identity photos are encrypted with a key derived from SESSION_SECRET.");
  return crypto.createHash("sha256").update("easytrip-master|" + (config.sessionSecret || "")).digest();
})();

const keys = new Map();
export function keyFor(purpose) {
  if (!keys.has(purpose)) {
    keys.set(purpose, Buffer.from(crypto.hkdfSync("sha256", MASTER, Buffer.alloc(0), "easytrip:" + purpose, 32)));
  }
  return keys.get(purpose);
}

export function fingerprint(purpose, text) {
  return crypto.createHmac("sha256", keyFor("fingerprint:" + purpose)).update(String(text)).digest("hex");
}

const MAGIC = Buffer.from("ETENC1");

export function encrypt(buffer, purpose = "files") {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyFor("encrypt:" + purpose), iv);
  const body = Buffer.concat([cipher.update(buffer), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

export function isEncrypted(buffer) {
  return buffer.length > MAGIC.length + 28 && buffer.subarray(0, MAGIC.length).equals(MAGIC);
}

export function decrypt(buffer, purpose = "files") {
  if (!isEncrypted(buffer)) return buffer;
  const iv = buffer.subarray(6, 18);
  const tag = buffer.subarray(18, 34);
  const decipher = crypto.createDecipheriv("aes-256-gcm", keyFor("encrypt:" + purpose), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(buffer.subarray(34)), decipher.final()]);
}

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export function randomCode(length) {
  const bytes = crypto.randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) out += ALPHABET[bytes[i] % 32];
  return out;
}

export function reference(prefix) {
  const code = randomCode(8);
  return `${prefix}-${code.slice(0, 4)}-${code.slice(4)}`;
}

import crypto from "crypto";
import config from "../config.js";

export const CODE_MINUTES = 10;
export const MAX_WRONG_CODES = 5;
export const MAX_CODES_SENT = 5;
export const RESEND_WAIT_SECONDS = 60;

export function createCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, "0");
}

export function fingerprint(code) {
  return crypto.createHmac("sha256", config.sessionSecret).update("login-code:" + code).digest("hex");
}

export function sameFingerprint(first, second) {
  const a = Buffer.from(String(first));
  const b = Buffer.from(String(second));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function maskEmail(email) {
  const at = email.lastIndexOf("@");
  const name = email.slice(0, at);
  const shown = name.slice(0, Math.min(2, Math.max(name.length - 1, 1)));
  return shown + "*".repeat(Math.max(name.length - shown.length, 1)) + email.slice(at);
}

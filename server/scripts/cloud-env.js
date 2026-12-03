// npm run cloud-env
// Makes .env.cloud: the settings for the online site, to paste into Vercel.
// - Gmail and Google sign-in settings are copied from your .env.
// - SESSION_SECRET and CRON_SECRET are new random values for production.
// - DATA_ENCRYPTION_KEY is the key your identity photos are encrypted with today, so the
//   copied photos stay readable online.
// - DB_HOST, DB_USER, DB_PASSWORD and SITE_URL are left for you to fill in.
// .env.cloud is never committed (.gitignore ignores .env.*). No value is printed here.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import rootDir from "../utils/path.js";

const localFile = path.join(rootDir, ".env");
const cloudFile = path.join(rootDir, ".env.cloud");

if (!fs.existsSync(localFile)) {
  console.error("There is no .env file. Copy .env.example to .env first.");
  process.exit(1);
}
const local = dotenv.parse(fs.readFileSync(localFile));
const existing = fs.existsSync(cloudFile) ? dotenv.parse(fs.readFileSync(cloudFile)) : {};

function encryptionKey() {
  const own = (local.DATA_ENCRYPTION_KEY || "").trim();
  if (/^[0-9a-fA-F]{64}$/.test(own)) return own;
  if (!local.SESSION_SECRET) return crypto.randomBytes(32).toString("hex");
  // The same key server/utils/secrets.js derives when DATA_ENCRYPTION_KEY is empty.
  return crypto.createHash("sha256").update("easytrip-master|" + local.SESSION_SECRET).digest("hex");
}

const NOT_COPIED = new Set([
  "PORT", "DB_HOST", "DB_PORT", "DB_USER", "DB_PASSWORD", "DB_NAME", "DB_SSL", "DB_SSL_CA",
  "SESSION_SECRET", "DATA_ENCRYPTION_KEY", "SITE_URL", "GOOGLE_REDIRECT_URI", "TRUST_PROXY",
  "PRINT_LOGIN_CODES", "EMAIL_DELIVERY", "STORAGE_DRIVER", "CRON_SECRET", "NODE_ENV",
]);

const values = {
  NODE_ENV: "production",
  SITE_URL: "",
  DB_HOST: "",
  DB_PORT: "4000",
  DB_USER: "",
  DB_PASSWORD: "",
  DB_NAME: "easytrip_db",
  DB_SSL: "true",
  SESSION_SECRET: crypto.randomBytes(48).toString("base64url"),
  DATA_ENCRYPTION_KEY: encryptionKey(),
  CRON_SECRET: crypto.randomBytes(32).toString("base64url"),
};
for (const [key, value] of Object.entries(local)) {
  if (!NOT_COPIED.has(key) && String(value).trim() !== "") values[key] = value;
}
// Values already in .env.cloud are kept (so you can run this again safely).
for (const [key, value] of Object.entries(existing)) {
  if (String(value).trim() !== "") values[key] = value;
}

// Plain values paste best into Vercel; quotes are only used when a value needs them.
const quote = (value) => (/\n|\s#|^\s|\s$/.test(value) ? JSON.stringify(value) : value);
if (values.GMAIL_APP_PASSWORD) values.GMAIL_APP_PASSWORD = String(values.GMAIL_APP_PASSWORD).replace(/\s/g, "");
const lines = [
  "# Settings for the online site. Paste this whole file into Vercel:",
  "# Project → Settings → Environment Variables → (paste in the Key field). Never commit it.",
  ...Object.entries(values).map(([key, value]) => `${key}=${quote(String(value))}`),
  "",
];
fs.writeFileSync(cloudFile, lines.join("\n"), { mode: 0o600 });

const missing = Object.entries(values).filter(([, value]) => String(value).trim() === "").map(([key]) => key);
console.log(`${existing && Object.keys(existing).length ? "Updated" : "Created"} .env.cloud with: ${Object.keys(values).join(", ")}.`);
if (missing.length) console.log(`Still to fill in: ${missing.join(", ")}.`);

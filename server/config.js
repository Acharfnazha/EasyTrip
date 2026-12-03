import path from "path";
import dotenv from "dotenv";
import rootDir from "./utils/path.js";

dotenv.config({ path: path.join(rootDir, ".env"), quiet: true });

const port = Number(process.env.PORT) || 3000;

// Vercel sets VERCEL=1 on its build machines and in its functions. Locally it is not set,
// so everything below keeps the localhost defaults.
const onVercel = Boolean(process.env.VERCEL);
const vercelUrl = (process.env.VERCEL_PROJECT_PRODUCTION_URL || "").trim();

const siteUrl = (process.env.SITE_URL || "").trim().replace(/\/+$/, "")
  || (onVercel && vercelUrl ? `https://${vercelUrl}` : `http://localhost:${port}`);

// Cloud MySQL services (TiDB Cloud, Aiven...) only accept encrypted connections.
// DB_SSL=true turns TLS on; it is on by default on Vercel. DB_SSL_CA is only needed
// when the provider uses its own certificate authority (TiDB Cloud does not).
function databaseTls() {
  const setting = (process.env.DB_SSL || "").trim().toLowerCase();
  const ca = (process.env.DB_SSL_CA || "").replace(/\\n/g, "\n").trim();
  const wanted = setting ? setting === "true" : onVercel || Boolean(ca);
  if (!wanted) return undefined;
  return { minVersion: "TLSv1.2", rejectUnauthorized: true, ...(ca ? { ca } : {}) };
}

const config = {
  port: port,

  onVercel: onVercel,

  siteUrl: siteUrl,

  isProduction: process.env.NODE_ENV === "production" || onVercel,

  sessionSecret: process.env.SESSION_SECRET,

  db: {
    host: process.env.DB_HOST || "localhost",
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "easytrip_db",
    ssl: databaseTls(),
  },

  // TiDB Cloud doesn't accept "LIMIT ?" in prepared statements. DB_PREPARED_STATEMENTS=false
  // (automatic for *.tidbcloud.com) makes the site fill in values on its side instead.
  dbPreparedStatements: process.env.DB_PREPARED_STATEMENTS
    ? process.env.DB_PREPARED_STATEMENTS.trim().toLowerCase() !== "false"
    : !/\.tidbcloud\.com$/i.test(process.env.DB_HOST || ""),

  requireVerifiedId: (process.env.REQUIRE_VERIFIED_ID || "true").trim().toLowerCase() !== "false",

  mail: {
    user: (process.env.GMAIL_USER || "").trim(),
    password: (process.env.GMAIL_APP_PASSWORD || "").replace(/\s/g, ""),
  },

  google: {
    clientId: (process.env.GOOGLE_CLIENT_ID || "").trim(),
    clientSecret: (process.env.GOOGLE_CLIENT_SECRET || "").trim(),
    redirectUri: (process.env.GOOGLE_REDIRECT_URI || "").trim() || `${siteUrl}/api/auth/google/callback`,
  },

  email: {
    fromName: (process.env.EMAIL_FROM_NAME || "EasyTrip").trim(),
    replyTo: (process.env.EMAIL_REPLY_TO || process.env.GMAIL_USER || "").trim(),
    supportEmail: (process.env.SUPPORT_EMAIL || process.env.EMAIL_REPLY_TO || process.env.GMAIL_USER || "").trim(),
    supportPhone: (process.env.SUPPORT_PHONE || "").trim(),
    maxAttempts: 5,
  },

  currency: "USD",

  commissionPercent: Math.min(Math.max(Number(process.env.PLATFORM_COMMISSION_PERCENT) || 0, 0), 50),

  bookings: {
    confirmHours: Math.max(Number(process.env.BOOKING_CONFIRM_HOURS) || 48, 1),
    reminderHours: Math.max(Number(process.env.BOOKING_REMINDER_HOURS) || 48, 1),
  },

  identity: {
    autoApprove: (process.env.ID_AUTO_APPROVE || "off").trim().toLowerCase() === "on",
    biometricProvider: (process.env.ID_BIOMETRIC_PROVIDER || "local").trim().toLowerCase(),
    faceMatchValidated: (process.env.ID_FACE_MATCH_VALIDATED || "").trim().toLowerCase() === "true",
    retentionDays: Math.max(Number(process.env.ID_DATA_RETENTION_DAYS) || 180, 7),
  },

  schedulerEnabled: (process.env.SCHEDULER_ENABLED || "true").trim().toLowerCase() !== "false",

  // Where uploaded photos are kept. "disk": in public/assets/images/uploads and private/ (the
  // default on your computer). "database": in the stored_files table (the default on Vercel,
  // whose disk is read-only and is wiped after each request).
  storageDriver: (process.env.STORAGE_DRIVER || (onVercel ? "database" : "disk")).trim().toLowerCase(),

  // Vercel Cron sends this secret, so nobody else can start the background jobs.
  cronSecret: (process.env.CRON_SECRET || "").trim(),

  invoice: {
    companyName: (process.env.INVOICE_COMPANY_NAME || "EasyTrip").trim(),
    companyAddress: (process.env.INVOICE_COMPANY_ADDRESS || "").trim(),
    companyRegistration: (process.env.INVOICE_COMPANY_REGISTRATION || "").trim(),
  },
};

export default config;

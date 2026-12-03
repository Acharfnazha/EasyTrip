import path from "path";
import dotenv from "dotenv";
import rootDir from "./utils/path.js";

dotenv.config({ path: path.join(rootDir, ".env"), quiet: true });

const port = Number(process.env.PORT) || 3000;

const config = {
  port: port,

  siteUrl: (process.env.SITE_URL || "").trim().replace(/\/+$/, "") || `http://localhost:${port}`,

  isProduction: process.env.NODE_ENV === "production",

  sessionSecret: process.env.SESSION_SECRET,

  db: {
    host: process.env.DB_HOST || "localhost",
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "easytrip_db",
  },

  requireVerifiedId: (process.env.REQUIRE_VERIFIED_ID || "true").trim().toLowerCase() !== "false",

  mail: {
    user: (process.env.GMAIL_USER || "").trim(),
    password: (process.env.GMAIL_APP_PASSWORD || "").replace(/\s/g, ""),
  },

  google: {
    clientId: (process.env.GOOGLE_CLIENT_ID || "").trim(),
    clientSecret: (process.env.GOOGLE_CLIENT_SECRET || "").trim(),
    redirectUri: (process.env.GOOGLE_REDIRECT_URI || "").trim() || `http://localhost:${port}/api/auth/google/callback`,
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

  invoice: {
    companyName: (process.env.INVOICE_COMPANY_NAME || "EasyTrip").trim(),
    companyAddress: (process.env.INVOICE_COMPANY_ADDRESS || "").trim(),
    companyRegistration: (process.env.INVOICE_COMPANY_REGISTRATION || "").trim(),
  },
};

export default config;

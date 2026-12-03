import fs from "fs";
import path from "path";
import nodemailer from "nodemailer";
import sharp from "sharp";
import config from "../config.js";
import rootDir from "./path.js";

const smtp = {
  host: (process.env.SMTP_HOST || "").trim(),
  port: Number(process.env.SMTP_PORT) || 587,
  secure: (process.env.SMTP_SECURE || "").trim().toLowerCase() === "true",
  user: (process.env.SMTP_USER || "").trim(),
  pass: process.env.SMTP_PASS || "",
};
const isTest = process.env.NODE_ENV === "test" || (process.env.EMAIL_DELIVERY || "").trim().toLowerCase() === "off";

export const emailIsSetUp = !isTest && Boolean(smtp.host || (config.mail.user && config.mail.password));
export const SENDER_ADDRESS = (process.env.EMAIL_FROM || "").trim() || config.mail.user || smtp.user;

let transporter = null;
if (emailIsSetUp) {
  transporter = smtp.host
    ? nodemailer.createTransport({ host: smtp.host, port: smtp.port, secure: smtp.secure, auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined })
    : nodemailer.createTransport({ service: "gmail", auth: { user: config.mail.user, pass: config.mail.password } });
}

const TEST_DOMAINS = /(@|\.)(example\.(com|net|org)|test|example|invalid|localhost)$/i;

export function canGetEmail(address) {
  return !TEST_DOMAINS.test(String(address || ""));
}

export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

let logoPromise = null;
function logoPng() {
  if (!logoPromise) {
    logoPromise = sharp(fs.readFileSync(path.join(rootDir, "public", "assets", "images", "brand", "logo.svg")), { density: 300 })
      .resize({ height: 80 }).png().toBuffer().catch(() => null);
  }
  return logoPromise;
}

const SIGN_OFF = ["Best regards,", "The EasyTrip Team"];

function supportLine() {
  const parts = [];
  if (config.email.supportEmail) parts.push(config.email.supportEmail);
  if (config.email.supportPhone) parts.push(config.email.supportPhone);
  return parts.length ? `Need help? Contact EasyTrip support: ${parts.join(" · ")}` : `Need help? Contact us at ${config.siteUrl}/contact.html`;
}

export function buildNotice(notice) {
  const details = (notice.details || []).filter(([, value]) => value !== undefined && value !== null && value !== "");
  const notes = notice.notes || [];

  const text = [
    notice.greeting,
    "",
    ...notice.lines.flatMap((line) => [line, ""]),
    ...(details.length > 0 ? [...details.map(([label, value]) => `${label}: ${value}`), ""] : []),
    ...(notice.button ? [`${notice.button.label}: ${notice.button.url}`, ""] : []),
    ...(notice.closing ? [notice.closing, ""] : []),
    ...(notice.security ? [notice.security, ""] : []),
    ...notes.flatMap((note) => [note, ""]),
    ...SIGN_OFF,
    "",
    "--",
    supportLine(),
  ].join("\n");

  const rows = details.map(([label, value]) => `
            <tr>
              <td style="padding:10px 12px 10px 0;border-bottom:1px solid #e6edf3;color:#56627a;font-size:14px;vertical-align:top">${escapeHtml(label)}</td>
              <td style="padding:10px 0;border-bottom:1px solid #e6edf3;color:#13203a;font-size:14px;font-weight:600;text-align:right;vertical-align:top">${escapeHtml(value)}</td>
            </tr>`).join("");

  const button = notice.button ? `
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:8px 0 20px"><tr>
            <td style="border-radius:10px;background:#0077A8">
              <a href="${escapeHtml(notice.button.url)}" style="display:inline-block;padding:12px 22px;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;border-radius:10px">${escapeHtml(notice.button.label)}</a>
            </td></tr></table>` : "";

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><title>${escapeHtml(notice.subject)}</title></head>
<body style="margin:0;padding:0;background:#eef3f7">
  <div style="display:none;max-height:0;overflow:hidden">${escapeHtml(notice.lines[0] || notice.subject)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#eef3f7;padding:24px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;font-family:Inter,Arial,Helvetica,sans-serif;color:#13203a">
        <tr><td style="padding:18px 24px;border-radius:14px 14px 0 0;background:#001B48">
          <img src="cid:easytrip-logo" alt="" height="32" style="vertical-align:middle;height:32px;border:0">
          <span style="vertical-align:middle;margin-left:8px;color:#ffffff;font-size:20px;font-weight:800;letter-spacing:.2px">Easy<span style="color:#97CADB">Trip</span></span>
        </td></tr>
        <tr><td style="padding:28px 24px 8px;background:#ffffff">
          ${notice.heading ? `<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#001B48">${escapeHtml(notice.heading)}</h1>` : ""}
          <p style="margin:0 0 16px;font-size:16px">${escapeHtml(notice.greeting)}</p>
          ${notice.lines.map((line) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.55">${escapeHtml(line)}</p>`).join("\n          ")}
          ${rows ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:6px 0 20px;border-top:1px solid #e6edf3;border-collapse:collapse">${rows}
          </table>` : ""}
          ${button}
          ${notice.closing ? `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#33405a">${escapeHtml(notice.closing)}</p>` : ""}
          ${notice.security ? `<p style="margin:0 0 14px;padding:12px 14px;border-radius:10px;background:#fff6e5;color:#6b4a00;font-size:14px;line-height:1.5">${escapeHtml(notice.security)}</p>` : ""}
          ${notes.map((note) => `<p style="margin:0 0 10px;color:#56627a;font-size:13px;line-height:1.5">${escapeHtml(note)}</p>`).join("\n          ")}
          <p style="margin:18px 0 22px;font-size:15px;line-height:1.55">${SIGN_OFF.map(escapeHtml).join("<br>")}</p>
        </td></tr>
        <tr><td style="padding:16px 24px;border-radius:0 0 14px 14px;background:#f6f9fb;border-top:1px solid #e6edf3;color:#56627a;font-size:12px;line-height:1.5">
          ${escapeHtml(supportLine())}<br>
          <a href="${escapeHtml(config.siteUrl)}" style="color:#0077A8;text-decoration:none">${escapeHtml(config.siteUrl.replace(/^https?:\/\//, ""))}</a>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;

  return { subject: notice.subject, text, html };
}

export async function deliver({ to, subject, html, text, attachments = [] }) {
  if (!transporter) throw Object.assign(new Error("Email is not set up"), { code: "NOT_SET_UP" });
  const logo = await logoPng();
  await transporter.sendMail({
    from: { name: config.email.fromName, address: SENDER_ADDRESS },
    replyTo: config.email.replyTo || undefined,
    to,
    subject,
    text,
    html,
    attachments: [...(logo ? [{ filename: "easytrip-logo.png", content: logo, cid: "easytrip-logo" }] : []), ...attachments],
  });
}

export const TEAM_ADDRESS = (process.env.TEAM_EMAIL || "").trim() || config.mail.user || config.email.supportEmail;

import db from "./database.js";
import config from "../config.js";
import { emailIsSetUp, canGetEmail, deliver, buildNotice } from "./mailer.js";
import { invoicePdfAttachment } from "./invoice-pdf.js";
import { keepAlive, runLater } from "./background.js";

const RETRY_MINUTES = [1, 5, 30, 120];
const BATCH = 10;

function shortError(error) {
  return String((error && (error.code ? `${error.code}: ` : "") + (error.message || error)) || "error").slice(0, 250);
}

export async function enqueue(to, notice, options = {}) {
  if (!to) return null;
  const email = buildNotice(notice);
  const skippedReason = !emailIsSetUp ? "Email delivery is not set up" : !canGetEmail(to) ? "Reserved test address" : null;
  const [result] = await db.execute(
    `INSERT IGNORE INTO email_outbox
       (dedupe_key, template, to_address, user_id, subject, html_body, text_body, attachments, status, last_error)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [options.dedupeKey || null, options.template || "notice", to, options.userId || null, email.subject.slice(0, 200),
     email.html, email.text, options.attachments ? JSON.stringify(options.attachments) : null,
     skippedReason ? "skipped" : "queued", skippedReason]
  );
  if (result.affectedRows === 0) return null;
  if (!skippedReason) runLater(processOutbox);
  return result.insertId;
}

export function enqueueQuietly(to, notice, options) {
  keepAlive(enqueue(to, notice, options).catch((error) => {
    console.error(`An email could not be queued (${error.code || error.message}).`);
  }));
}

export async function sendNow(to, notice, options = {}) {
  const email = buildNotice(notice);
  let status = "sent";
  let error = null;
  if (!emailIsSetUp) { status = "skipped"; error = "Email delivery is not set up"; }
  else if (!canGetEmail(to)) { status = "skipped"; error = "Reserved test address"; }
  else {
    try {
      await deliver({ to, subject: email.subject, html: email.html, text: email.text });
    } catch (sendError) {
      status = "failed";
      error = shortError(sendError);
    }
  }
  await db.execute(
    `INSERT INTO email_outbox (template, to_address, user_id, subject, status, attempts, last_error, sent_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, IF(? = 'sent', NOW(), NULL))`,
    [options.template || "code", to, options.userId || null, email.subject.slice(0, 200), status, error, status]
  ).catch(() => {});
  return status === "sent";
}

async function resolveAttachments(list) {
  const files = [];
  for (const item of list || []) {
    if (item.kind === "invoice") {
      const attachment = await invoicePdfAttachment(item.invoiceId);
      if (attachment) files.push(attachment);
    }
  }
  return files;
}

let running = false;
let runAgain = false;

export async function processOutbox() {
  if (!emailIsSetUp) return 0;
  if (running) {
    // An email was queued while a pass is running: the running pass does one more round.
    runAgain = true;
    return 0;
  }
  running = true;
  runAgain = false;
  let sent = 0;
  try {
    await db.execute("UPDATE email_outbox SET status = 'queued' WHERE status = 'sending' AND updated_at < NOW() - INTERVAL 10 MINUTE");
    const [rows] = await db.execute(
      `SELECT email_id, to_address, subject, html_body, text_body, attachments, attempts
       FROM email_outbox WHERE status = 'queued' AND next_attempt_at <= NOW()
       ORDER BY email_id LIMIT ${BATCH}`
    );
    for (const row of rows) {
      const [claim] = await db.execute("UPDATE email_outbox SET status = 'sending' WHERE email_id = ? AND status = 'queued'", [row.email_id]);
      if (claim.affectedRows === 0) continue;
      try {
        const attachments = await resolveAttachments(typeof row.attachments === "string" ? JSON.parse(row.attachments) : row.attachments);
        await deliver({ to: row.to_address, subject: row.subject, html: row.html_body, text: row.text_body, attachments });
        await db.execute("UPDATE email_outbox SET status = 'sent', attempts = attempts + 1, sent_at = NOW(), last_error = NULL WHERE email_id = ?", [row.email_id]);
        sent++;
      } catch (error) {
        const attempts = row.attempts + 1;
        const giveUp = attempts >= config.email.maxAttempts;
        const wait = RETRY_MINUTES[Math.min(attempts - 1, RETRY_MINUTES.length - 1)];
        await db.execute(
          `UPDATE email_outbox SET status = ?, attempts = ?, last_error = ?,
             next_attempt_at = NOW() + INTERVAL ? MINUTE WHERE email_id = ?`,
          [giveUp ? "failed" : "queued", attempts, shortError(error), wait, row.email_id]
        );
        console.error(`Email #${row.email_id} could not be sent (attempt ${attempts}${giveUp ? ", giving up" : ""}).`);
      }
    }
  } finally {
    running = false;
  }
  if (runAgain) sent += await processOutbox();
  return sent;
}

export async function retryEmail(emailId) {
  const [result] = await db.execute(
    "UPDATE email_outbox SET status = 'queued', next_attempt_at = NOW(), attempts = 0, last_error = NULL WHERE email_id = ? AND status = 'failed' AND html_body IS NOT NULL",
    [emailId]
  );
  if (result.affectedRows > 0) runLater(processOutbox);
  return result.affectedRows > 0;
}

export async function findEmails(filters) {
  const conditions = [];
  const values = [];
  if (filters.status) { conditions.push("e.status = ?"); values.push(filters.status); }
  if (filters.template) { conditions.push("e.template = ?"); values.push(filters.template); }
  if (filters.search) {
    conditions.push("(e.to_address LIKE ? OR e.subject LIKE ?)");
    const pattern = "%" + filters.search.replace(/[%_\\]/g, "\\$&") + "%";
    values.push(pattern, pattern);
  }
  const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
  const offset = (filters.page - 1) * filters.limit;
  const [[{ total }]] = await db.execute(`SELECT COUNT(*) AS total FROM email_outbox e ${where}`, values);
  const [rows] = await db.execute(
    `SELECT e.email_id, e.template, e.to_address, e.subject, e.status, e.attempts, e.last_error,
            e.next_attempt_at, e.sent_at, e.created_at, (e.html_body IS NOT NULL) AS retryable
     FROM email_outbox e ${where}
     ORDER BY e.email_id DESC LIMIT ? OFFSET ?`,
    [...values, filters.limit, offset]
  );
  const [counts] = await db.execute("SELECT status, COUNT(*) AS total FROM email_outbox GROUP BY status");
  return { rows, total, counts: Object.fromEntries(counts.map((row) => [row.status, row.total])) };
}

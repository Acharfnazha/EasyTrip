import db, { isTiDB } from "./database.js";
import config from "../config.js";
import { processOutbox } from "./outbox.js";
import * as Booking from "../models/booking.js";
import * as Ticket from "../models/ticket.js";
import * as IdDocument from "../models/id-document.js";
import { deleteUnusedOlderThan, deleteOldScanPhotos } from "./document-photo.js";
import { runLater } from "./background.js";
import { audit } from "./audit.js";
import * as notices from "./notices.js";

async function withLock(name, work) {
  // TiDB accepts a wait of 1 second at least; MySQL can answer at once.
  const wait = (await isTiDB()) ? 1 : 0;
  const connection = await db.getConnection();
  try {
    const [[{ got }]] = await connection.query("SELECT GET_LOCK(?, ?) AS got", ["easytrip:" + name, wait]);
    if (!got) return null;
    try {
      return await work();
    } finally {
      await connection.query("SELECT RELEASE_LOCK(?)", ["easytrip:" + name]);
    }
  } finally {
    connection.release();
  }
}

export async function runReservationJobs() {
  return withLock("reservations", async () => {
    const report = { expired: 0, completed: 0, reminders: 0, feedback: 0 };

    for (const id of await Booking.expireStale()) {
      const row = await Booking.findById(id);
      notices.reservationClosed("stay", row, { paymentStatus: row.payment_status, amount: row.total_price }, "expired");
      await audit(null, "booking.expired", "booking", id, { reference: row.reference });
      report.expired++;
    }
    for (const id of await Ticket.expireStale()) {
      const row = await Ticket.findById(id);
      notices.reservationClosed("ticket", row, { paymentStatus: row.payment_status, amount: row.total_price }, "expired");
      await audit(null, "ticket.expired", "ticket", id, { reference: row.reference });
      report.expired++;
    }

    report.completed += (await Booking.completeFinished()).length;
    report.completed += await Ticket.completeFinished();

    for (const id of await Booking.findDueReminders(config.bookings.reminderHours)) {
      if (await Booking.markReminder(id)) {
        notices.reservationReminder("stay", await Booking.findById(id));
        report.reminders++;
      }
    }
    for (const id of await Ticket.findDueReminders(config.bookings.reminderHours)) {
      if (await Ticket.markReminder(id)) {
        notices.reservationReminder("ticket", await Ticket.findById(id));
        report.reminders++;
      }
    }
    for (const id of await Booking.findDueFeedback()) {
      if (await Booking.markFeedback(id)) {
        notices.feedbackRequest("stay", await Booking.findById(id));
        report.feedback++;
      }
    }
    for (const id of await Ticket.findDueFeedback()) {
      if (await Ticket.markFeedback(id)) {
        notices.feedbackRequest("ticket", await Ticket.findById(id));
        report.feedback++;
      }
    }
    return report;
  });
}

export async function runRetention() {
  return withLock("retention", async () => {
    const days = config.identity.retentionDays;
    const cleared = await IdDocument.purgeOldReviewData(days);
    const keep = new Set((await IdDocument.filesInUse()).flatMap((row) => [row.document_file, row.document_back_file]).filter(Boolean));
    const photos = await deleteUnusedOlderThan(Math.min(days, 30), keep);
    if (cleared || photos) await audit(null, "retention.run", "system", null, { clearedOcrRecords: cleared, deletedPhotos: photos, days });
    return { cleared, photos };
  });
}

let timers = [];

export function startScheduler() {
  if (!config.schedulerEnabled || timers.length) return;
  const safely = (name, job) => () => job().catch((error) => console.error(`Scheduled job "${name}" failed (${error.code || error.message}).`));
  timers = [
    setInterval(safely("emails", processOutbox), 20 * 1000),
    setInterval(safely("reservations", runReservationJobs), 5 * 60 * 1000),
    setInterval(safely("retention", runRetention), 24 * 3600 * 1000),
  ];
  timers.forEach((timer) => timer.unref());
  setTimeout(safely("reservations", runReservationJobs), 10 * 1000).unref();
  setTimeout(safely("emails", processOutbox), 3 * 1000).unref();
}

export function stopScheduler() {
  timers.forEach(clearInterval);
  timers = [];
}

// Vercel has no server that stays on, so the timers above don't run there. Instead:
// - every visit starts the due jobs in the background (at most once a minute per instance),
// - Vercel Cron calls /api/cron/daily once a day for the daily clean-up.
// GET_LOCK makes sure two instances never run the same job at the same time.
const EMAILS_EVERY_MS = 60 * 1000;
const RESERVATIONS_EVERY_MS = 5 * 60 * 1000;
let lastEmails = 0;
let lastReservations = 0;

function report(name) {
  return (error) => console.error(`Scheduled job "${name}" failed (${error.code || error.message}).`);
}

export function runJobsOnRequests(req, res, next) {
  const now = Date.now();
  if (config.schedulerEnabled && now - lastEmails >= EMAILS_EVERY_MS) {
    lastEmails = now;
    const reservationsDue = now - lastReservations >= RESERVATIONS_EVERY_MS;
    if (reservationsDue) lastReservations = now;
    runLater(async () => {
      await processOutbox().catch(report("emails"));
      if (reservationsDue) await runReservationJobs().catch(report("reservations"));
    });
  }
  next();
}

export async function runDailyJobs() {
  const result = {};
  result.emailsSent = await processOutbox();
  result.reservations = await runReservationJobs();
  result.retention = await runRetention();
  deleteOldScanPhotos();
  lastEmails = lastReservations = Date.now();
  return result;
}

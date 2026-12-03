import config from "../config.js";
import * as Booking from "../models/booking.js";
import * as Invoice from "../models/invoice.js";
import * as IdDocument from "../models/id-document.js";
import { checkBooking, checkBookingFilters, checkBookingStatus } from "../validators/bookings.js";
import { hasErrors, readPositiveInt, readText, today } from "../validators/common.js";
import { money } from "../utils/money.js";
import { renderInvoicePdf } from "../utils/invoice-pdf.js";
import { audit } from "../utils/audit.js";
import db from "../utils/database.js";
import * as notices from "../utils/notices.js";

export function bookingJson(row, withUser) {
  const booking = {
    id: row.booking_id,
    reference: row.reference,
    status: row.status,
    statusLabel: notices.STATUS_LABELS[row.status],
    paymentStatus: row.payment_status,
    paymentLabel: notices.PAYMENT_LABELS[row.payment_status],
    startDate: row.start_date,
    endDate: row.end_date,
    nights: row.nights,
    travelers: row.travelers,
    specialRequests: row.special_requests || null,
    subtotal: row.subtotal_price === null ? null : Number(row.subtotal_price),
    total: Number(row.total_price),
    discountPercent: row.discount_percent ?? null,
    paidWithCredit: row.paid_with_credit === null ? null : Number(row.paid_with_credit),
    expiresAt: row.status === "pending" ? row.expires_at : null,
    decisionNote: row.decision_note || null,
    createdAt: row.created_at,
    invoice: row.invoice_id ? { id: row.invoice_id, number: row.invoice_number } : null,
    review: row.review_rating ? { rating: row.review_rating } : null,
    canReview: row.status === "completed" && !row.review_rating,
    stay: {
      id: row.acc_id,
      name: row.stay_name,
      type: row.stay_type,
      image: row.image,
      imageAlt: row.image_alt,
      location: row.dest_name === row.country ? row.country : row.dest_name + ", " + row.country,
      cancellationPolicy: row.cancellation_policy || null,
    },
    provider: { name: row.provider_name || "EasyTrip", own: Boolean(row.provider_id) },
  };
  if (withUser) booking.user = { id: row.user_id, name: (row.first_name + " " + row.last_name).trim(), email: row.email };
  return booking;
}

function readId(req, res) {
  const id = readPositiveInt(req.params.id);
  if (!id) res.status(400).json({ error: "The booking id must be a whole number of 1 or more." });
  return id;
}

function notFound(res) {
  res.status(404).json({ error: "This booking does not exist." });
}

export async function createBooking(req, res) {
  const { data, errors } = checkBooking(req.body || {});
  if (hasErrors(errors)) return res.status(400).json({ error: "Please correct the highlighted fields.", fields: errors });

  if (config.requireVerifiedId && !(await IdDocument.isVerified(req.user.user_id))) {
    return res.status(403).json({
      error: "Verify your identity before you book: on My account, scan your identity document and take a selfie.",
      code: "not-verified",
    });
  }

  const result = await Booking.createWithCredit({ ...data, userId: req.user.user_id, today: today() });
  const problems = {
    "no-stay": [404, { error: "This stay is not available (it may have been removed)." }],
    "own-listing": [409, { error: "You can't book your own listing." }],
    "too-many-guests": [409, { error: "Please correct the highlighted fields.", fields: { travelers: `This stay accepts ${result.maxGuests} guests at most.` } }],
    duplicate: [409, { error: "You already requested this stay for these dates. See My bookings.", code: "duplicate" }],
    "dates-taken": [409, { error: "Please choose other dates.", code: "dates-taken", fields: { startDate: "Some of these nights are already booked. Choose other dates." } }],
  };
  if (problems[result.problem]) return res.status(problems[result.problem][0]).json(problems[result.problem][1]);
  if (result.problem === "no-credit") {
    const missing = (Number(result.total) - Number(result.credit)).toFixed(2);
    return res.status(409).json({
      error: `This stay costs ${money(result.total)} and your wallet has ${money(result.credit)}. You need ${money(missing)} more. ` +
        "Contact the EasyTrip team to add funds to your wallet.",
      code: "no-credit", total: Number(result.total), credit: Number(result.credit),
    });
  }

  const row = await Booking.findById(result.bookingId);
  const confirmer = row.provider_id ? { email: row.provider_email, first_name: row.provider_first_name } : null;
  notices.reservationRequested("stay", row, result.credit, confirmer);
  res.status(201).json({
    message: `Your booking request ${row.reference} was sent${result.discount ? ` with ${result.discount.percent}% off (${result.discount.name})` : ""}. ` +
      `${money(result.total)} is reserved from your wallet (${money(result.credit)} available). ` +
      "You will receive an email as soon as it is confirmed. If it isn't, the reserved amount is released.",
    booking: bookingJson(row, false),
    credit: Number(result.credit),
  });
}

export async function getMyBookings(req, res) {
  const rows = await Booking.findByUser(req.user.user_id);
  res.json({ bookings: rows.map((row) => bookingJson(row, false)) });
}

export async function cancelMyBooking(req, res) {
  const id = readId(req, res);
  if (!id) return;
  const result = await Booking.cancel(id, "customer", req.user.user_id, null, today());
  if (result.problem === "not-found") return notFound(res);
  if (result.problem === "started") return res.status(409).json({ error: "This stay has already started, so it can't be cancelled here. Send us a message instead." });
  if (result.problem === "already-closed") return res.status(409).json({ error: `This booking is already ${result.status}.` });

  const row = await Booking.findById(id);
  notices.reservationClosed("stay", row, { paymentStatus: result.paymentStatus, amount: result.refunded }, "customer");
  res.json({
    message: Number(result.refunded) > 0
      ? `Your booking is cancelled, and ${money(result.refunded)} is back in your wallet.`
      : "Your booking is cancelled.",
    booking: bookingJson(row, false),
    refunded: Number(result.refunded),
  });
}

export async function reviewBooking(req, res) {
  const id = readId(req, res);
  if (!id) return;
  const rating = readPositiveInt(String(req.body && req.body.rating !== undefined ? req.body.rating : ""));
  const comment = readText(req.body && req.body.comment).replace(/\s+/g, " ");
  const fields = {};
  if (!rating || rating > 5) fields.rating = "Choose from 1 to 5 stars.";
  if (comment.length > 1000) fields.comment = "1000 characters at most.";
  if (Object.keys(fields).length) return res.status(400).json({ error: "Please correct the highlighted fields.", fields });
  const row = await Booking.findById(id);
  if (!row || row.user_id !== req.user.user_id) return notFound(res);
  if (row.status !== "completed") return res.status(409).json({ error: "You can review a stay once it is completed." });
  try {
    await db.execute("INSERT INTO reviews (booking_id, user_id, acc_id, rating, comment) VALUES (?, ?, ?, ?, ?)",
      [id, req.user.user_id, row.acc_id, rating, comment || null]);
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ error: "You already reviewed this stay." });
    throw error;
  }
  res.status(201).json({ message: "Thank you for your review!" });
}

export async function downloadInvoice(req, res) {
  const id = readPositiveInt(req.params.id);
  if (!id) return res.status(400).json({ error: "The invoice id must be a whole number." });
  const invoice = await Invoice.findById(id);
  const allowed = invoice && (req.user.role === "admin" || invoice.user_id === req.user.user_id ||
    (invoice.provider_id && invoice.provider_id === req.user.user_id));
  if (!allowed) return res.status(404).json({ error: "This invoice does not exist." });
  if (req.user.role === "admin") await audit(req, "invoice.downloaded", "invoice", id);
  const pdf = await renderInvoicePdf(invoice);
  res.set({
    "Content-Type": "application/pdf",
    "Content-Disposition": `${req.query.download === "1" ? "attachment" : "inline"}; filename="EasyTrip-${invoice.invoice_number}.pdf"`,
    "Cache-Control": "private, no-store",
  });
  res.send(pdf);
}

export async function getBookedDates(req, res) {
  const id = readPositiveInt(req.params.id);
  if (!id) return res.status(400).json({ error: "The stay id must be a whole number of 1 or more." });
  const rows = await Booking.findBookedDates(id);
  res.json({ booked: rows.map((row) => ({ startDate: row.start_date, endDate: row.end_date })) });
}

export async function decide(id, decision, actor, req) {
  const before = await Booking.findById(id);
  if (!before || (!actor.isAdmin && before.provider_id !== actor.userId)) return [404, { error: "This booking does not exist." }];

  let result;
  if (decision.status === "confirmed") {
    result = await Booking.confirm(id, actor, decision.note);
  } else if (decision.status === "rejected") {
    result = await Booking.reject(id, actor, decision.note);
  } else {
    if (!actor.isAdmin) return [403, { error: "Only EasyTrip can cancel a booking. Reject a pending request, or contact us." }];
    result = await Booking.cancel(id, "admin", actor.userId, decision.note, today());
  }
  if (result.problem === "not-found") return [404, { error: "This booking does not exist." }];
  if (result.problem === "not-pending") return [409, { error: `Only a pending request can be ${decision.status}. This one is ${result.status}.` }];
  if (result.problem === "already-closed") return [409, { error: `This booking is already ${result.status}.` }];
  if (result.problem === "expired") return [409, { error: "This request's hold has expired, so it can't be confirmed any more. The customer's money is released automatically." }];

  const row = await Booking.findById(id);
  await audit(req, `booking.${decision.status}`, "booking", id, { reference: row.reference, note: decision.note || null });
  let message;
  if (decision.status === "confirmed") {
    notices.reservationConfirmed("stay", row, result.invoice);
    message = `Booking ${row.reference} is confirmed. Invoice ${result.invoice ? result.invoice.invoice_number : ""} was issued and emailed to the customer.`;
  } else {
    notices.reservationClosed("stay", row, { paymentStatus: result.paymentStatus, amount: result.refunded },
      decision.status === "rejected" ? "rejected" : "team");
    message = Number(result.refunded) > 0
      ? `Booking ${row.reference} is ${row.status}; ${money(result.refunded)} went back to the customer's wallet.`
      : `Booking ${row.reference} is ${row.status}.`;
  }
  return [200, { message, booking: bookingJson(row, true) }];
}

export async function listBookings(req, res) {
  const { data, errors } = checkBookingFilters(req.query);
  if (hasErrors(errors)) return res.status(400).json({ error: "Some list values are wrong.", fields: errors });
  const { rows, total } = await Booking.findAll(data);
  res.json({
    bookings: rows.map((row) => bookingJson(row, true)),
    pagination: { page: data.page, limit: data.limit, total, totalPages: Math.ceil(total / data.limit) },
  });
}

export async function changeBookingStatus(req, res) {
  const id = readId(req, res);
  if (!id) return;
  const { data, errors } = checkBookingStatus(req.body || {});
  if (hasErrors(errors)) return res.status(400).json({ error: "Please correct the highlighted fields.", fields: errors });
  const [status, body] = await decide(id, data, { userId: req.user.user_id, isAdmin: true }, req);
  res.status(status).json(body);
}

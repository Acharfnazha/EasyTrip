import config from "../config.js";
import * as Ticket from "../models/ticket.js";
import * as IdDocument from "../models/id-document.js";
import * as Discount from "../models/discount.js";
import { checkTicket, checkTicketFilters } from "../validators/tickets.js";
import { checkBookingStatus } from "../validators/bookings.js";
import { hasErrors, readPositiveInt, today } from "../validators/common.js";
import { FARES, ticketPrice } from "../utils/fares.js";
import { money } from "../utils/money.js";
import { applyPercent, bestDiscount } from "../utils/discounts.js";
import * as notices from "../utils/notices.js";
import { audit } from "../utils/audit.js";

function ticketJson(row, withUser) {
  const ticket = {
    id: row.ticket_id,
    type: row.type,
    origin: row.origin,
    destination: row.destination,
    tripType: row.trip_type,
    departDate: row.depart_date,
    returnDate: row.return_date,
    travelers: row.travelers,
    seatClass: row.seat_class,
    reference: row.reference,
    status: row.status,
    statusLabel: notices.STATUS_LABELS[row.status],
    paymentStatus: row.payment_status,
    paymentLabel: notices.PAYMENT_LABELS[row.payment_status],
    decisionNote: row.decision_note || null,
    invoice: row.invoice_id ? { id: row.invoice_id, number: row.invoice_number } : null,
    total: row.total_price === null ? null : Number(row.total_price),
    discountPercent: row.discount_percent ?? null,
    paidWithCredit: row.paid_with_credit === null ? null : Number(row.paid_with_credit),
    createdAt: row.created_at,
  };
  if (withUser) {
    ticket.user = {
      id: row.user_id,
      name: (row.first_name + " " + row.last_name).trim(),
      email: row.email,
    };
  }
  return ticket;
}

function readId(req, res) {
  const id = readPositiveInt(req.params.id);
  if (!id) res.status(400).json({ error: "The ticket id must be a whole number of 1 or more." });
  return id;
}

function notFound(res) {
  res.status(404).json({ error: "This ticket does not exist." });
}

async function ticketDiscount(user) {
  const discounts = await Discount.findCurrentFor(user ? user.user_id : null, today());
  return bestDiscount(discounts, { kind: "ticket" });
}

export async function getFares(req, res) {
  const discount = await ticketDiscount(req.user);
  res.json({ fares: FARES, discount: discount && { name: discount.name, percent: discount.percent } });
}

export async function createTicket(req, res) {
  const { data, errors } = checkTicket(req.body || {});
  if (hasErrors(errors)) {
    return res.status(400).json({ error: "Please correct the highlighted fields.", fields: errors });
  }

  if (config.requireVerifiedId && !(await IdDocument.isVerified(req.user.user_id))) {
    return res.status(403).json({
      error: "Verify your identity before you buy a ticket: on My account, save your identity document " +
        "and send a selfie. Our team checks it, usually within a day.",
      code: "not-verified",
    });
  }

  const fullPrice = ticketPrice(data.type, data.seatClass, data.travelers, data.tripType === "round").toFixed(2);
  const discount = await ticketDiscount(req.user);
  const total = discount ? applyPercent(fullPrice, discount.percent) : fullPrice;

  let result;
  try {
    result = await Ticket.createWithCredit({
      ...data, userId: req.user.user_id, total: total, subtotal: fullPrice, discountPercent: discount ? discount.percent : null,
    });
  } catch (error) {
    if (error.code === "ER_CHECK_CONSTRAINT_VIOLATED") {
      return res.status(400).json({
        error: "Please correct the highlighted fields.",
        fields: { destination: "Choose a destination that is different from where you are leaving from." },
      });
    }
    throw error;
  }

  if (result.problem === "duplicate") {
    return res.status(409).json({ error: "You just requested this same trip. See My tickets.", code: "duplicate" });
  }
  if (result.problem === "no-credit") {
    const missing = (Number(total) - Number(result.credit)).toFixed(2);
    return res.status(409).json({
      error: `This ticket costs ${money(total)} and you have ${money(result.credit)} of credit. ` +
        `You need ${money(missing)} more. Contact the EasyTrip team to add funds to your wallet.`,
      code: "no-credit",
      total: Number(total),
      credit: Number(result.credit),
    });
  }

  const row = await Ticket.findById(result.ticketId);
  notices.reservationRequested("ticket", row, result.credit, null);
  res.status(201).json({
    message: `Your ticket request ${row.reference} was sent${discount ? ` with ${discount.percent}% off (${discount.name})` : ""}. ` +
      `${money(total)} is reserved from your wallet (${money(result.credit)} available). We will email you when it is confirmed.`,
    ticket: ticketJson(row, false),
    credit: Number(result.credit),
  });
}

export async function getMyTickets(req, res) {
  const rows = await Ticket.findByUser(req.user.user_id);
  res.json({ tickets: rows.map((row) => ticketJson(row, false)) });
}

export async function cancelMyTicket(req, res) {
  const id = readId(req, res);
  if (!id) return;
  const result = await Ticket.cancel(id, "customer", req.user.user_id, null, today());
  if (result.problem === "not-found") return notFound(res);
  if (result.problem === "started") return res.status(409).json({ error: "The departure day has come, so this ticket can't be cancelled here. Send us a message instead." });
  if (result.problem === "already-closed") return res.status(409).json({ error: `This ticket is already ${result.status}.` });
  const row = await Ticket.findById(id);
  notices.reservationClosed("ticket", row, { paymentStatus: result.paymentStatus, amount: result.refunded }, "customer");
  res.json({
    message: Number(result.refunded) > 0 ? `Your ticket is cancelled, and ${money(result.refunded)} is back in your wallet.` : "Your ticket is cancelled.",
    ticket: ticketJson(row, false),
    refunded: Number(result.refunded),
  });
}

export async function listTickets(req, res) {
  const { data, errors } = checkTicketFilters(req.query);
  if (hasErrors(errors)) return res.status(400).json({ error: "Some list values are wrong.", fields: errors });
  const { rows, total } = await Ticket.findAll(data);
  res.json({
    tickets: rows.map((row) => ticketJson(row, true)),
    pagination: { page: data.page, limit: data.limit, total, totalPages: Math.ceil(total / data.limit) },
  });
}

export async function changeTicketStatus(req, res) {
  const id = readId(req, res);
  if (!id) return;
  const { data, errors } = checkBookingStatus(req.body || {});
  if (hasErrors(errors)) return res.status(400).json({ error: "Please correct the highlighted fields.", fields: errors });

  let result;
  if (data.status === "confirmed") result = await Ticket.confirm(id, req.user.user_id, data.note);
  else if (data.status === "rejected") result = await Ticket.reject(id, req.user.user_id, data.note);
  else result = await Ticket.cancel(id, "admin", req.user.user_id, data.note, today());
  if (result.problem === "not-found") return notFound(res);
  if (result.problem === "not-pending") return res.status(409).json({ error: `Only a pending ticket can be ${data.status}. This one is ${result.status}.` });
  if (result.problem === "already-closed") return res.status(409).json({ error: `This ticket is already ${result.status}.` });
  if (result.problem === "expired") return res.status(409).json({ error: "This ticket's hold has expired, so it can't be confirmed any more. The customer's money is released automatically." });

  const row = await Ticket.findById(id);
  await audit(req, `ticket.${data.status}`, "ticket", id, { reference: row.reference, note: data.note || null });
  let message;
  if (data.status === "confirmed") {
    notices.reservationConfirmed("ticket", row, result.invoice);
    message = `Ticket ${row.reference} is confirmed${result.invoice ? `; invoice ${result.invoice.invoice_number} was issued` : ""}.`;
  } else {
    notices.reservationClosed("ticket", row, { paymentStatus: result.paymentStatus, amount: result.refunded }, data.status === "rejected" ? "rejected" : "team");
    message = Number(result.refunded) > 0
      ? `Ticket ${row.reference} is ${row.status}; ${money(result.refunded)} went back to the customer's wallet.`
      : `Ticket ${row.reference} is ${row.status}.`;
  }
  res.json({ message, ticket: ticketJson(row, true) });
}

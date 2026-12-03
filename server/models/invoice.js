import db from "../utils/database.js";
import config from "../config.js";
import { toCents, fromCents } from "./provider-wallet.js";

const TRANSPORTS = { flight: "Flight", bus: "Bus", train: "Train" };
const CLASSES = { economy: "Economy", premium: "Premium", business: "Business", first: "First", standard: "Standard", sleeper: "Sleeper" };

function seller() {
  return {
    name: config.invoice.companyName,
    address: config.invoice.companyAddress,
    registration: config.invoice.companyRegistration,
    supportEmail: config.email.supportEmail,
    supportPhone: config.email.supportPhone,
    website: config.siteUrl,
  };
}

function amounts(row) {
  const total = toCents(row.total_price);
  const subtotal = row.subtotal_price !== null && row.subtotal_price !== undefined ? toCents(row.subtotal_price) : total;
  return { subtotal, discount: Math.max(subtotal - total, 0), total };
}

async function bookingSnapshot(connection, bookingId) {
  const [[row]] = await connection.execute(
    `SELECT b.booking_id, b.reference, b.user_id, b.provider_id, b.travelers, b.total_price, b.subtotal_price,
            b.discount_percent, b.payment_status, b.status, b.special_requests, b.created_at,
            DATE_FORMAT(b.start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(b.end_date, '%Y-%m-%d') AS end_date,
            DATEDIFF(b.end_date, b.start_date) AS nights,
            a.name AS stay_name, a.type AS stay_type, a.price AS unit_price, a.cancellation_policy,
            d.name AS dest_name, d.country,
            u.first_name, u.last_name, u.email,
            p.business_name, p.legal_name, p.phone_e164, pu.email AS provider_email
     FROM bookings b
     JOIN accommodations a ON a.acc_id = b.acc_id
     JOIN destinations d ON d.dest_id = a.dest_id
     JOIN users u ON u.user_id = b.user_id
     LEFT JOIN provider_profiles p ON p.user_id = b.provider_id
     LEFT JOIN users pu ON pu.user_id = b.provider_id
     WHERE b.booking_id = ?`,
    [bookingId]
  );
  if (!row) return null;
  const money = amounts(row);
  const nights = Number(row.nights);
  const unit = nights > 0 ? Math.round(money.subtotal / nights) : money.subtotal;
  return {
    row,
    money,
    data: {
      kind: "stay",
      bookingReference: row.reference,
      serviceName: row.stay_name,
      serviceType: row.stay_type === "chalet" ? "Chalet" : "Hotel",
      location: row.dest_name === row.country ? row.country : `${row.dest_name}, ${row.country}`,
      customer: { name: `${row.first_name} ${row.last_name}`.trim(), email: row.email },
      provider: row.provider_id
        ? { name: row.business_name || "", contact: row.legal_name || "", email: row.provider_email || "", phone: row.phone_e164 || "" }
        : { name: config.invoice.companyName, contact: "", email: config.email.supportEmail, phone: config.email.supportPhone },
      seller: seller(),
      dates: [["Check-in", row.start_date], ["Check-out", row.end_date]],
      bookedOn: row.created_at,
      lines: [{
        description: `${row.stay_name} (${row.stay_type === "chalet" ? "chalet" : "hotel"}) — ${nights} night${nights === 1 ? "" : "s"}, ${row.travelers} guest${row.travelers === 1 ? "" : "s"}`,
        quantity: nights, unitLabel: "night", unitPrice: fromCents(unit), amount: fromCents(money.subtotal),
      }],
      discountPercent: row.discount_percent,
      cancellationPolicy: row.cancellation_policy || "",
      specialRequests: row.special_requests || "",
    },
  };
}

async function ticketSnapshot(connection, ticketId) {
  const [[row]] = await connection.execute(
    `SELECT k.ticket_id, k.reference, k.user_id, k.type, k.origin, k.destination, k.trip_type, k.travelers,
            k.seat_class, k.total_price, k.subtotal_price, k.discount_percent, k.payment_status, k.status, k.created_at,
            DATE_FORMAT(k.depart_date, '%Y-%m-%d') AS depart_date, DATE_FORMAT(k.return_date, '%Y-%m-%d') AS return_date,
            u.first_name, u.last_name, u.email
     FROM tickets k JOIN users u ON u.user_id = k.user_id WHERE k.ticket_id = ?`,
    [ticketId]
  );
  if (!row || row.total_price === null) return null;
  const money = amounts(row);
  const legs = row.trip_type === "round" ? 2 : 1;
  const quantity = row.travelers * legs;
  const transport = TRANSPORTS[row.type];
  return {
    row,
    money,
    data: {
      kind: "ticket",
      bookingReference: row.reference,
      serviceName: `${transport} ${row.origin} to ${row.destination}`,
      serviceType: `${transport} ticket`,
      location: `${row.origin} to ${row.destination}`,
      customer: { name: `${row.first_name} ${row.last_name}`.trim(), email: row.email },
      provider: { name: config.invoice.companyName, contact: "", email: config.email.supportEmail, phone: config.email.supportPhone },
      seller: seller(),
      dates: [["Departure", row.depart_date], ...(row.return_date ? [["Return", row.return_date]] : [])],
      bookedOn: row.created_at,
      lines: [{
        description: `${transport} ticket, ${CLASSES[row.seat_class]} class, ${row.origin} to ${row.destination}` +
          `${legs === 2 ? " (round trip)" : " (one way)"} — ${row.travelers} passenger${row.travelers === 1 ? "" : "s"}`,
        quantity, unitLabel: legs === 2 ? "passenger per way" : "passenger", unitPrice: fromCents(Math.round(money.subtotal / quantity)),
        amount: fromCents(money.subtotal),
      }],
      discountPercent: row.discount_percent,
      cancellationPolicy: "",
      specialRequests: "",
    },
  };
}

export async function issue(connection, kind, id) {
  const column = kind === "ticket" ? "ticket_id" : "booking_id";
  const [existing] = await connection.execute(`SELECT * FROM invoices WHERE ${column} = ?`, [id]);
  if (existing.length > 0) return existing[0];

  const snapshot = kind === "ticket" ? await ticketSnapshot(connection, id) : await bookingSnapshot(connection, id);
  if (!snapshot) return null;
  const { row, money, data } = snapshot;
  const paymentStatus = row.payment_status === "captured" ? "Paid" : row.payment_status === "held" ? "Reserved" : "Not paid";

  const [created] = await connection.execute(
    `INSERT INTO invoices (booking_id, ticket_id, user_id, provider_id, currency, subtotal, discount_amount, total, payment_status, data)
     VALUES (?, ?, ?, ?, ?, CAST(? AS DECIMAL(12,2)), CAST(? AS DECIMAL(12,2)), CAST(? AS DECIMAL(12,2)), ?, ?)`,
    [kind === "ticket" ? null : id, kind === "ticket" ? id : null, row.user_id, row.provider_id || null, config.currency,
     fromCents(money.subtotal), fromCents(money.discount), fromCents(money.total), paymentStatus, JSON.stringify(data)]
  );
  const number = `INV-${new Date().getFullYear()}-${String(created.insertId).padStart(6, "0")}`;
  await connection.execute("UPDATE invoices SET invoice_number = ? WHERE invoice_id = ?", [number, created.insertId]);
  const [[invoice]] = await connection.execute("SELECT * FROM invoices WHERE invoice_id = ?", [created.insertId]);
  return invoice;
}

export async function markPayment(connection, kind, id, paymentStatus) {
  const column = kind === "ticket" ? "ticket_id" : "booking_id";
  await connection.execute(`UPDATE invoices SET payment_status = ? WHERE ${column} = ?`, [paymentStatus, id]);
}

export async function findById(invoiceId) {
  const [[row]] = await db.execute("SELECT * FROM invoices WHERE invoice_id = ?", [invoiceId]);
  return row;
}

export async function findFor(kind, id) {
  const column = kind === "ticket" ? "ticket_id" : "booking_id";
  const [[row]] = await db.execute(`SELECT * FROM invoices WHERE ${column} = ?`, [id]);
  return row;
}

export function parseData(invoice) {
  return typeof invoice.data === "string" ? JSON.parse(invoice.data) : invoice.data;
}

import fs from "fs";
import path from "path";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import rootDir from "./path.js";
import * as Invoice from "../models/invoice.js";

const NAVY = "#001B48";
const PRIMARY = "#0077A8";
const MUTED = "#56627a";
const LINE = "#dbe5ee";

let logo = null;
async function logoPng() {
  if (!logo) {
    logo = sharp(fs.readFileSync(path.join(rootDir, "public", "assets", "images", "brand", "logo.svg")), { density: 300 })
      .resize({ height: 120 }).png().toBuffer().catch(() => null);
  }
  return logo;
}

function money(value, currency) {
  return Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " " + currency;
}

function day(iso) {
  if (!iso) return "";
  return new Date(String(iso).slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

function safe(text) {
  return String(text ?? "").replace(/[^\x20-\x7E -ſ–—’“”•]/g, "?");
}

export async function renderInvoicePdf(invoice) {
  const data = Invoice.parseData(invoice);
  const doc = new PDFDocument({ size: "A4", margin: 48, info: { Title: `Invoice ${invoice.invoice_number}`, Author: data.seller.name } });
  const chunks = [];
  doc.on("data", (chunk) => chunks.push(chunk));
  const done = new Promise((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));

  const left = 48;
  const right = doc.page.width - 48;
  const width = right - left;

  doc.rect(0, 0, doc.page.width, 96).fill(NAVY);
  const image = await logoPng();
  if (image) doc.image(image, left, 28, { height: 40 });
  doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(22).text("EasyTrip", left + 52, 36);
  doc.fontSize(20).text("INVOICE", left, 30, { width, align: "right" });
  doc.font("Helvetica").fontSize(10).text(safe(invoice.invoice_number), left, 58, { width, align: "right" });

  let y = 120;
  doc.fillColor(MUTED).fontSize(9).font("Helvetica");
  const meta = [
    ["Invoice number", invoice.invoice_number],
    ["Issue date", day(new Date(invoice.issued_at).toISOString())],
    ["Booking reference", data.bookingReference],
    ["Payment status", invoice.payment_status],
  ];
  meta.forEach(([label, value], index) => {
    const x = left + (index % 2) * (width / 2);
    const rowY = y + Math.floor(index / 2) * 30;
    doc.fillColor(MUTED).fontSize(8).text(label.toUpperCase(), x, rowY);
    doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(11).text(safe(value), x, rowY + 11);
    doc.font("Helvetica");
  });
  y += 72;

  const column = (x, title, lines) => {
    doc.fillColor(PRIMARY).font("Helvetica-Bold").fontSize(9).text(title.toUpperCase(), x, y);
    let lineY = y + 14;
    lines.filter(Boolean).forEach((line, index) => {
      doc.fillColor(index === 0 ? NAVY : "#33405a").font(index === 0 ? "Helvetica-Bold" : "Helvetica").fontSize(10)
        .text(safe(line), x, lineY, { width: width / 3 - 10 });
      lineY = doc.y + 2;
    });
    return lineY;
  };
  const s = data.seller;
  const p = data.provider;
  const bottoms = [
    column(left, "Billed to", [data.customer.name, data.customer.email]),
    column(left + width / 3, "Service provider", [p.name, p.contact, p.email, p.phone]),
    column(left + (2 * width) / 3, "Issued by", [s.name, s.address, s.registration ? `Reg. ${s.registration}` : "", s.supportEmail, s.supportPhone]),
  ];
  y = Math.max(...bottoms) + 18;

  doc.moveTo(left, y).lineTo(right, y).strokeColor(LINE).stroke();
  y += 12;
  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(12).text(safe(data.serviceName), left, y);
  y = doc.y + 2;
  const facts = [data.serviceType, data.location, ...data.dates.map(([label, value]) => `${label}: ${day(value)}`)].filter(Boolean);
  doc.fillColor(MUTED).font("Helvetica").fontSize(10).text(safe(facts.join("   •   ")), left, y, { width });
  y = doc.y + 16;

  const cols = [left, left + width * 0.55, left + width * 0.68, left + width * 0.84];
  doc.rect(left, y, width, 22).fill("#eef5f9");
  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(9);
  doc.text("DESCRIPTION", cols[0] + 8, y + 7);
  doc.text("QTY", cols[1], y + 7, { width: cols[2] - cols[1] - 6, align: "right" });
  doc.text("UNIT PRICE", cols[2], y + 7, { width: cols[3] - cols[2] - 6, align: "right" });
  doc.text("AMOUNT", cols[3], y + 7, { width: right - cols[3] - 8, align: "right" });
  y += 30;
  for (const line of data.lines) {
    doc.fillColor("#13203a").font("Helvetica").fontSize(10);
    doc.text(safe(line.description), cols[0] + 8, y, { width: cols[1] - cols[0] - 16 });
    const rowBottom = doc.y;
    doc.text(String(line.quantity), cols[1], y, { width: cols[2] - cols[1] - 6, align: "right" });
    doc.text(money(line.unitPrice, invoice.currency), cols[2], y, { width: cols[3] - cols[2] - 6, align: "right" });
    doc.text(money(line.amount, invoice.currency), cols[3], y, { width: right - cols[3] - 8, align: "right" });
    y = Math.max(rowBottom, doc.y) + 10;
  }
  doc.moveTo(left, y).lineTo(right, y).strokeColor(LINE).stroke();
  y += 12;

  const totals = [["Subtotal", money(invoice.subtotal, invoice.currency)]];
  if (Number(invoice.discount_amount) > 0 || data.discountPercent) {
    totals.push([`Discount${data.discountPercent ? ` (${data.discountPercent}%)` : ""}`,
      Number(invoice.discount_amount) > 0 ? "-" + money(invoice.discount_amount, invoice.currency) : "Included"]);
  }
  for (const [label, value] of totals) {
    doc.fillColor(MUTED).font("Helvetica").fontSize(10).text(label, cols[2], y, { width: cols[3] - cols[2] - 6, align: "right" });
    doc.fillColor("#13203a").text(value, cols[3], y, { width: right - cols[3] - 8, align: "right" });
    y += 18;
  }
  doc.rect(cols[2] - 10, y, right - cols[2] + 10, 30).fill(NAVY);
  doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(12).text("Total", cols[2], y + 9, { width: cols[3] - cols[2] - 6, align: "right" });
  doc.text(money(invoice.total, invoice.currency), cols[3] - 20, y + 9, { width: right - cols[3] + 12, align: "right" });
  y += 46;

  doc.fillColor(MUTED).font("Helvetica").fontSize(9);
  doc.text(`Payment method: EasyTrip wallet. Payment status: ${invoice.payment_status}. All amounts in ${invoice.currency}. No taxes or fees were applied to this booking.`, left, y, { width });
  y = doc.y + 8;
  if (data.cancellationPolicy) { doc.text(safe(`Cancellation policy: ${data.cancellationPolicy}`), left, y, { width }); y = doc.y + 8; }
  if (data.specialRequests) { doc.text(safe(`Special requests: ${data.specialRequests}`), left, y, { width }); y = doc.y + 8; }

  const support = [s.supportEmail, s.supportPhone, s.website].filter(Boolean).join("   •   ");
  doc.fillColor(MUTED).fontSize(8).text(safe(`Thank you for choosing EasyTrip. Customer support: ${support}`), left, doc.page.height - 70, { width, align: "center" });

  doc.end();
  return done;
}

export async function invoicePdfAttachment(invoiceId) {
  const invoice = await Invoice.findById(invoiceId);
  if (!invoice) return null;
  return { filename: `EasyTrip-${invoice.invoice_number}.pdf`, content: await renderInvoicePdf(invoice), contentType: "application/pdf" };
}

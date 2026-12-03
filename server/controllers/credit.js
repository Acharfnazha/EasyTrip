import * as Credit from "../models/credit.js";
import * as User from "../models/user.js";
import { checkCreditChange, checkUserFilters, checkLedgerFilters, MAX_CREDIT } from "../validators/credit.js";
import { hasErrors, readPositiveInt } from "../validators/common.js";
import { verificationStage } from "../utils/verification-stage.js";
import { money } from "../utils/money.js";
import { audit } from "../utils/audit.js";
import * as notices from "../utils/notices.js";

const HISTORY_ROWS = 100;

function transactionJson(row) {
  return {
    id: row.transaction_id,
    reference: row.reference,
    type: row.type,
    amount: Number(row.amount),
    currency: row.currency || "USD",
    balanceAfter: Number(row.balance_after),
    stay: row.stay_name,
    bookingReference: row.booking_reference || row.ticket_reference || null,
    ticket: row.ticket_type ? { type: row.ticket_type, origin: row.ticket_origin, destination: row.ticket_destination } : null,
    note: row.note,
    externalReference: row.external_reference || null,
    createdAt: row.created_at,
  };
}

export async function getMyCredit(req, res) {
  const [rows, reserved] = await Promise.all([Credit.findByUser(req.user.user_id, HISTORY_ROWS), Credit.reservedTotal(req.user.user_id)]);
  res.json({
    credit: Number(req.user.credit),
    available: Number(req.user.credit),
    reserved: Number(reserved),
    currency: "USD",
    history: rows.map(transactionJson),
  });
}

export async function listUsers(req, res) {
  const { data, errors } = checkUserFilters(req.query);
  if (hasErrors(errors)) return res.status(400).json({ error: "Some list values are wrong.", fields: errors });
  const { rows, total } = await User.findAllForAdmin(data);
  res.json({
    users: rows.map((row) => ({
      id: row.user_id,
      name: (row.first_name + " " + row.last_name).trim(),
      email: row.email,
      role: row.role,
      status: row.status,
      statusReason: row.status_reason,
      emailVerified: Boolean(row.email_verified_at),
      credit: Number(row.credit),
      bookings: row.booking_count,
      tickets: row.ticket_count,
      idStatus: row.id_status,
      providerStatus: row.provider_status || null,
      businessName: row.business_name || null,
      stage: verificationStage(row.id_status, row.role, row.provider_status).label,
      lastLoginAt: row.last_login_at,
      isYou: row.user_id === req.user.user_id,
      createdAt: row.created_at,
    })),
    pagination: { page: data.page, limit: data.limit, total, totalPages: Math.ceil(total / data.limit) },
  });
}

async function readUser(req, res) {
  const id = readPositiveInt(req.params.id);
  if (!id) {
    res.status(400).json({ error: "The user id must be a whole number of 1 or more." });
    return undefined;
  }
  const user = await User.findById(id);
  if (!user) res.status(404).json({ error: "This account does not exist (it may have been deleted)." });
  return user;
}

export async function getUserCredit(req, res) {
  const user = await readUser(req, res);
  if (!user) return;
  const [rows, reserved] = await Promise.all([Credit.findByUser(user.user_id, HISTORY_ROWS), Credit.reservedTotal(user.user_id)]);
  res.json({ credit: Number(user.credit), reserved: Number(reserved), history: rows.map(transactionJson) });
}

export async function changeUserCredit(req, res) {
  const user = await readUser(req, res);
  if (!user) return;
  const { data, errors } = checkCreditChange(req.body || {});
  if (data.action === "add" && !data.externalReference) {
    errors.externalReference = "Enter the reference of the payment you received (receipt, transfer or cash slip number).";
  }
  if (data.action === "remove" && !data.note) errors.note = "Explain the correction: the customer sees it in their history.";
  if (hasErrors(errors)) return res.status(400).json({ error: "Please correct the highlighted fields.", fields: errors });

  const adding = data.action === "add";
  const result = await Credit.changeByAdmin(
    user.user_id, adding ? data.amount : "-" + data.amount, adding ? "top_up" : "deduction",
    req.user.user_id, data.note, MAX_CREDIT,
    { idempotencyKey: data.idempotencyKey || null, externalReference: adding ? data.externalReference : null }
  );

  if (result && result.duplicate) {
    return res.status(409).json({
      error: result.duplicate.reference
        ? `This deposit was already recorded (${result.duplicate.reference}). Nothing was added twice.`
        : "This deposit was already recorded. Nothing was added twice.",
      code: "duplicate",
      fields: { externalReference: "This payment reference was already recorded as a deposit." },
    });
  }
  if (result === null) {
    return res.status(409).json({
      error: "Please correct the highlighted fields.",
      fields: {
        amount: adding
          ? `A wallet can hold ${money(MAX_CREDIT)} at most. This one has ${money(user.credit)}.`
          : `This wallet only has ${money(user.credit)} available, so you can't remove ${money(data.amount)}.`,
      },
    });
  }

  await audit(req, adding ? "wallet.deposit" : "wallet.deduction", "user", user.user_id, {
    reference: result.reference, amount: data.amount, externalReference: data.externalReference || null, note: data.note || null,
  });
  if (adding) notices.depositConfirmed(user, { reference: result.reference, amount: data.amount, balanceAfter: result.balance, createdAt: result.createdAt });
  else notices.creditRemoved(user, { reference: result.reference, amount: data.amount, balanceAfter: result.balance, note: data.note });

  const name = (user.first_name + " " + user.last_name).trim();
  const rows = await Credit.findByUser(user.user_id, HISTORY_ROWS);
  res.status(201).json({
    message: adding
      ? `Deposit ${result.reference}: ${money(data.amount)} was credited to ${name}'s wallet (now ${money(result.balance)}). A confirmation email was sent.`
      : `${money(data.amount)} was removed from ${name}'s wallet (now ${money(result.balance)}). Reference ${result.reference}.`,
    reference: result.reference,
    credit: Number(result.balance),
    history: rows.map(transactionJson),
  });
}

export async function listLedger(req, res) {
  const { data, errors } = checkLedgerFilters(req.query);
  if (hasErrors(errors)) return res.status(400).json({ error: "Some list values are wrong.", fields: errors });
  const [{ rows, total }, totals] = await Promise.all([Credit.findAll(data), Credit.totals()]);
  res.json({
    transactions: rows.map((row) => ({
      ...transactionJson(row),
      user: { id: row.user_id, name: `${row.first_name} ${row.last_name}`.trim(), email: row.email },
      adminEmail: row.admin_email || null,
    })),
    totals: { deposits: Number(totals.deposits), depositCount: totals.deposit_count, walletBalances: Number(totals.wallet_balances) },
    pagination: { page: data.page, limit: data.limit, total, totalPages: Math.ceil(total / data.limit) },
  });
}

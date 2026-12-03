import * as Provider from "../models/provider.js";
import * as User from "../models/user.js";
import * as Wallet from "../models/provider-wallet.js";
import * as Booking from "../models/booking.js";
import * as Accommodation from "../models/accommodation.js";
import { checkProviderDecision, checkWithdrawalChange, readId } from "../validators/provider.js";
import { hasErrors, readPositiveInt, readText } from "../validators/common.js";
import { findEmails, retryEmail, processOutbox } from "../utils/outbox.js";
import { findAuditLogs, audit } from "../utils/audit.js";
import { verificationStage } from "../utils/verification-stage.js";
import { money } from "../utils/money.js";
import * as notices from "../utils/notices.js";
import { walletJson, withdrawalJson } from "./provider.js";
import { bookingJson } from "./bookings.js";

function page(query, fallbackLimit = 20) {
  const pageNumber = query.page === undefined ? 1 : readPositiveInt(query.page);
  const limit = query.limit === undefined ? fallbackLimit : readPositiveInt(query.limit);
  if (!pageNumber || !limit || limit > 100) return null;
  return { page: pageNumber, limit };
}

function badList(res) {
  res.status(400).json({ error: "page and limit must be whole numbers (limit 100 at most)." });
}

const PROVIDER_STATUSES = ["draft", "pending", "info_required", "approved", "rejected", "suspended"];

export async function listProviders(req, res) {
  const paging = page(req.query);
  const status = readText(req.query.status);
  const search = readText(req.query.q);
  if (!paging || (status && !PROVIDER_STATUSES.includes(status)) || search.length > 100) return badList(res);
  const [{ rows, total }, counts] = await Promise.all([Provider.findAll({ ...paging, status, search }), Provider.countByStatus()]);
  res.json({
    providers: rows.map((row) => ({
      userId: row.user_id,
      name: `${row.first_name} ${row.last_name}`.trim(),
      email: row.email,
      accountStatus: row.account_status,
      emailVerified: Boolean(row.email_verified_at),
      legalName: row.legal_name,
      phone: row.phone_e164,
      businessName: row.business_name,
      category: row.business_category,
      location: row.business_location,
      description: row.description,
      extraInfo: row.extra_info,
      status: row.status,
      idStatus: row.id_status,
      stage: verificationStage(row.id_status, "provider", row.status).label,
      submittedAt: row.submitted_at,
      reviewedAt: row.reviewed_at,
      reviewNote: row.review_note,
      listings: row.listing_count,
      bookings: row.booking_count,
      wallet: row.available_balance === null ? null : walletJson({ ...row, currency: "USD" }),
    })),
    counts,
    pagination: { ...paging, total, totalPages: Math.ceil(total / paging.limit) },
  });
}

export async function getProvider(req, res) {
  const id = readId(req.params.userId);
  const profile = id ? await Provider.findByUser(id) : null;
  if (!profile) return res.status(404).json({ error: "This provider does not exist." });
  const [listings, bookings, wallet, transactions, withdrawals] = await Promise.all([
    Accommodation.findByProvider(id),
    Booking.findAll({ providerId: id, page: 1, limit: 50 }),
    Wallet.getWallet(id),
    Wallet.findTransactions(id, 50),
    Wallet.findWithdrawals({ providerId: id, page: 1, limit: 50 }),
  ]);
  res.json({
    listings: listings.map((row) => ({ id: row.acc_id, name: row.name, type: row.type, price: Number(row.price), status: row.status, bookings: row.booking_count })),
    bookings: bookings.rows.map((row) => bookingJson(row, true)),
    wallet: walletJson(wallet),
    transactions: transactions.map((row) => ({
      reference: row.reference, type: row.type, pendingChange: Number(row.pending_change), availableChange: Number(row.available_change),
      reservedChange: Number(row.reserved_change), availableAfter: Number(row.available_after), note: row.note,
      bookingReference: row.booking_reference, withdrawalReference: row.withdrawal_reference, createdAt: row.created_at,
    })),
    withdrawals: withdrawals.rows.map(withdrawalJson),
  });
}

export async function decideProvider(req, res) {
  const id = readId(req.params.userId);
  if (!id) return res.status(400).json({ error: "The user id must be a whole number." });
  const { data, errors } = checkProviderDecision(req.body || {});
  if (hasErrors(errors)) return res.status(400).json({ error: "Please correct the highlighted fields.", fields: errors });
  const user = await User.findById(id);
  const profile = await Provider.findByUser(id);
  if (!user || !profile) return res.status(404).json({ error: "This provider application does not exist." });
  if (data.decision === "approve") {
    if (user.role === "admin") {
      return res.status(409).json({ error: "This account is an admin. Change its role first if it should run a business." });
    }
    if (!user.id_verified) {
      return res.status(409).json({ error: "This applicant's identity is not verified yet. Verify the identity first (Verifications), then approve the business." });
    }
  }
  if (!(await Provider.decide(id, data.decision, req.user.user_id, data.note))) {
    return res.status(409).json({ error: `This decision isn't possible for an application that is ${profile.status}.` });
  }
  if (data.decision === "approve" && user.role !== "provider") await User.setRole(id, "provider");
  await audit(req, `provider.${data.decision}`, "user", id, { businessName: profile.business_name, note: data.note || null });
  const status = Provider.DECISIONS[data.decision].to;
  if (status === "approved") notices.providerApproved(user);
  else notices.providerDecision(user, status, data.note);
  const messages = {
    approved: `${profile.business_name} is approved. The provider can now publish listings and receive bookings.`,
    rejected: `${profile.business_name}'s application was rejected and the applicant was emailed.`,
    info_required: "The applicant was emailed what information is needed.",
    suspended: `${profile.business_name} is suspended: its listings are hidden and it can't receive bookings or withdraw.`,
  };
  res.json({ message: messages[status] });
}

export async function listWithdrawals(req, res) {
  const paging = page(req.query);
  const status = readText(req.query.status);
  const search = readText(req.query.q);
  if (!paging || (status && !Wallet.WITHDRAWAL_STATUSES.includes(status)) || search.length > 100) return badList(res);
  const [{ rows, total }, open] = await Promise.all([Wallet.findWithdrawals({ ...paging, status, search }), Wallet.countOpenWithdrawals()]);
  res.json({
    withdrawals: rows.map((row) => ({ ...withdrawalJson(row), nextStatuses: Wallet.NEXT_STATUSES[row.status] })),
    open: { count: open.n, amount: Number(open.amount) },
    pagination: { ...paging, total, totalPages: Math.ceil(total / paging.limit) },
  });
}

export async function changeWithdrawal(req, res) {
  const id = readId(req.params.id);
  if (!id) return res.status(400).json({ error: "The withdrawal id must be a whole number." });
  const { data, errors } = checkWithdrawalChange(req.body || {});
  if (hasErrors(errors)) return res.status(400).json({ error: "Please correct the highlighted fields.", fields: errors });
  const result = await Wallet.changeWithdrawal(id, data.status, { userId: req.user.user_id, isAdmin: true },
    { note: data.note, externalReference: data.externalReference });
  if (result.problem === "not-found") return res.status(404).json({ error: "This withdrawal does not exist." });
  if (result.problem === "not-allowed") return res.status(409).json({ error: `A withdrawal that is ${result.status.replace("_", " ")} can't become ${data.status.replace("_", " ")}.` });

  const w = result.withdrawal;
  await audit(req, `withdrawal.${data.status}`, "withdrawal", id, {
    reference: w.reference, amount: w.amount, from: result.previous, externalReference: data.externalReference || null, note: data.note || null,
  });
  const provider = await User.findById(w.provider_id);
  if (data.status === "completed") {
    const wallet = await Wallet.getWallet(w.provider_id);
    notices.withdrawalCompleted(provider, w, wallet.available_balance);
  } else if (data.status === "rejected") {
    notices.withdrawalClosed(provider, w, "rejected");
  }
  const messages = {
    under_review: "The withdrawal is now under review.",
    approved: "The withdrawal is approved. Send the payment, then mark it completed with the payment reference.",
    processing: "The withdrawal is marked as processing (payment in progress).",
    completed: `Withdrawal ${w.reference} is completed (${money(w.amount)}). The provider was emailed the confirmation.`,
    rejected: `Withdrawal ${w.reference} was rejected; ${money(w.amount)} is available to the provider again.`,
  };
  res.json({ message: messages[data.status], withdrawal: withdrawalJson(w) });
}

const EMAIL_STATUSES = ["queued", "sending", "sent", "failed", "skipped"];

export async function listEmails(req, res) {
  const paging = page(req.query, 25);
  const status = readText(req.query.status);
  const search = readText(req.query.q);
  if (!paging || (status && !EMAIL_STATUSES.includes(status)) || search.length > 100) return badList(res);
  const { rows, total, counts } = await findEmails({ ...paging, status, search, template: readText(req.query.template) });
  res.json({
    emails: rows.map((row) => ({
      id: row.email_id, template: row.template, to: row.to_address, subject: row.subject, status: row.status,
      attempts: row.attempts, lastError: row.last_error, nextAttemptAt: row.next_attempt_at, sentAt: row.sent_at,
      createdAt: row.created_at, retryable: row.status === "failed" && Boolean(row.retryable),
    })),
    counts,
    pagination: { ...paging, total, totalPages: Math.ceil(total / paging.limit) },
  });
}

export async function retryFailedEmail(req, res) {
  const id = readId(req.params.id);
  if (!id) return res.status(400).json({ error: "The email id must be a whole number." });
  if (!(await retryEmail(id))) {
    return res.status(409).json({ error: "Only a failed email can be retried (a sent email is never sent twice, and verification codes are never stored)." });
  }
  await audit(req, "email.retry", "email", id);
  res.json({ message: "The email was queued again." });
}

export async function runOutbox(req, res) {
  const sent = await processOutbox();
  res.json({ message: `${sent} queued email(s) were sent.` });
}

export async function listAudit(req, res) {
  const paging = page(req.query, 30);
  const action = readText(req.query.action);
  const targetType = readText(req.query.targetType);
  const targetId = readText(req.query.targetId);
  if (!paging || action.length > 60 || targetType.length > 40 || targetId.length > 40) return badList(res);
  const { rows, total } = await findAuditLogs({ ...paging, action, targetType, targetId });
  res.json({
    entries: rows.map((row) => ({
      id: row.audit_id, actor: row.actor_email || (row.actor_role === "cli" ? "Server command line" : row.actor_role === "system" ? "System" : "Deleted account"),
      action: row.action, targetType: row.target_type, targetId: row.target_id,
      details: typeof row.details === "string" ? JSON.parse(row.details) : row.details, ip: row.ip_address, createdAt: row.created_at,
    })),
    pagination: { ...paging, total, totalPages: Math.ceil(total / paging.limit) },
  });
}

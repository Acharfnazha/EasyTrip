import * as Provider from "../models/provider.js";
import * as User from "../models/user.js";
import * as Accommodation from "../models/accommodation.js";
import * as Destination from "../models/destination.js";
import * as Booking from "../models/booking.js";
import * as Wallet from "../models/provider-wallet.js";
import { checkProviderProfile, checkWithdrawal, readId } from "../validators/provider.js";
import { checkStayForm } from "../validators/stays.js";
import { checkBookingStatus, checkBookingFilters } from "../validators/bookings.js";
import { hasErrors } from "../validators/common.js";
import { deleteUploadedImage, UPLOADS_URL } from "../utils/file.js";
import { verificationStage } from "../utils/verification-stage.js";
import { audit } from "../utils/audit.js";
import { money } from "../utils/money.js";
import * as notices from "../utils/notices.js";
import { bookingJson, decide } from "./bookings.js";

function profileJson(profile) {
  if (!profile) return null;
  return {
    legalName: profile.legal_name,
    phone: profile.phone_e164,
    phoneCountry: profile.phone_country,
    businessName: profile.business_name,
    category: profile.business_category,
    location: profile.business_location,
    description: profile.description,
    extraInfo: profile.extra_info,
    status: profile.status,
    submittedAt: profile.submitted_at,
    reviewedAt: profile.reviewed_at,
    reviewNote: ["rejected", "info_required", "suspended"].includes(profile.status) ? profile.review_note : null,
  };
}

export function walletJson(wallet) {
  return {
    currency: wallet.currency || "USD",
    pending: Number(wallet.pending_balance),
    available: Number(wallet.available_balance),
    reserved: Number(wallet.reserved_balance),
    totalEarned: Number(wallet.total_earned),
    totalWithdrawn: Number(wallet.total_withdrawn),
  };
}

export function withdrawalJson(row) {
  return {
    id: row.withdrawal_id,
    reference: row.reference,
    amount: Number(row.amount),
    currency: row.currency,
    status: row.status,
    payoutMethod: row.payout_method,
    payoutDetails: row.payout_details,
    providerNote: row.provider_note,
    adminNote: row.admin_note,
    externalReference: row.external_reference,
    reviewedAt: row.reviewed_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    provider: { id: row.provider_id, name: `${row.first_name} ${row.last_name}`.trim(), email: row.email, business: row.business_name, phone: row.phone_e164 },
    reviewedBy: row.reviewed_by_email || null,
    completedBy: row.completed_by_email || null,
  };
}

export async function getMe(req, res) {
  const profile = await Provider.findByUser(req.user.user_id);
  const stage = verificationStage(req.user.id_status, req.user.role, profile ? profile.status : null);
  const approved = profile && profile.status === "approved" && req.user.id_verified;
  res.json({
    role: req.user.role,
    emailVerified: Boolean(req.user.email_verified_at),
    idStatus: req.user.id_status || null,
    idVerified: Boolean(req.user.id_verified),
    stage: stage.key,
    stageLabel: stage.label,
    profile: profileJson(profile),
    canUseBusinessTools: Boolean(approved),
    wallet: approved ? walletJson(await Wallet.getWallet(req.user.user_id)) : null,
  });
}

export async function becomeProvider(req, res) {
  if (req.user.role === "admin") return res.status(409).json({ error: "An administrator account can't be a provider account." });
  if (req.user.role === "provider") return res.json({ message: "Your account is already a provider account." });
  await User.setRole(req.user.user_id, "provider");
  await audit(req, "provider.account_converted", "user", req.user.user_id);
  res.json({ message: "Your account can now apply as a service provider. Fill in your business details and submit them." });
}

export async function saveProfile(req, res) {
  const { data, errors } = checkProviderProfile(req.body || {});
  if (hasErrors(errors)) return res.status(400).json({ error: "Please correct the highlighted fields.", fields: errors });
  const existing = await Provider.findByUser(req.user.user_id);
  if (existing && ["approved", "suspended"].includes(existing.status)) {
    return res.status(409).json({ error: "Your business is already reviewed. Contact EasyTrip to change these details." });
  }
  if (existing && existing.status === "pending" && data.submit) {
    return res.status(409).json({ error: "Your application is already waiting for review." });
  }
  if (data.submit) {
    if (!req.user.email_verified_at) return res.status(409).json({ error: "Verify your email first (log in with the emailed code)." });
    if (!req.user.id_status || req.user.id_status === "unverified" || req.user.id_status === "rejected") {
      return res.status(409).json({
        error: "Complete your identity verification first (scan your document and take your selfie on My account), then submit your application.",
        code: "identity-first",
      });
    }
  }
  await Provider.save(req.user.user_id, data, data.submit);
  await audit(req, data.submit ? "provider.submitted" : "provider.draft_saved", "user", req.user.user_id, { businessName: data.businessName });
  const profile = await Provider.findByUser(req.user.user_id);
  if (data.submit) notices.providerSubmitted(req.user, profile);
  res.json({
    message: data.submit
      ? "Your application was submitted. Our team will review it and may call you; you will receive an email with the decision."
      : "Your details were saved as a draft.",
    profile: profileJson(profile),
  });
}

function listingJson(row) {
  return {
    id: row.acc_id, name: row.name, type: row.type, category: row.category, setting: row.setting,
    price: Number(row.price), maxGuests: row.max_guests, description: row.description,
    cancellationPolicy: row.cancellation_policy, checkInTime: row.check_in_time, checkOutTime: row.check_out_time,
    image: row.image, imageAlt: row.image_alt, status: row.status,
    destination: { id: row.dest_id, name: row.dest_name, country: row.country },
    bookings: row.booking_count, pendingRequests: row.pending_count,
  };
}

function discardUpload(req) {
  if (req.file) deleteUploadedImage(UPLOADS_URL + req.file.filename);
}

async function ownListing(req, res) {
  const id = readId(req.params.id);
  const row = id ? await Accommodation.findById(id) : null;
  if (!row || row.provider_id !== req.user.user_id) {
    discardUpload(req);
    res.status(404).json({ error: "This listing does not exist." });
    return null;
  }
  return row;
}

export async function listListings(req, res) {
  const [rows, destinations] = await Promise.all([Accommodation.findByProvider(req.user.user_id), Destination.findAll()]);
  res.json({
    listings: rows.map(listingJson),
    destinations: destinations.map((d) => ({ id: d.dest_id, name: d.name, country: d.country, season: d.season })),
  });
}

export async function createListing(req, res) {
  try {
    const { data, errors } = checkStayForm(req.body || {}, req.file, true);
    if (data.destId && !errors.destId && !(await Destination.findById(data.destId))) errors.destId = "Choose a destination from the list.";
    if (hasErrors(errors)) {
      discardUpload(req);
      return res.status(400).json({ error: "Please correct the highlighted fields.", fields: errors });
    }
    data.image = UPLOADS_URL + req.file.filename;
    data.status = req.body.status === "hidden" ? "hidden" : "published";
    const id = await Accommodation.create(data, req.user.user_id);
    await audit(req, "listing.created", "listing", id, { name: data.name });
    const [row] = (await Accommodation.findByProvider(req.user.user_id)).filter((one) => one.acc_id === id);
    res.status(201).json({ message: `"${data.name}" was ${data.status === "published" ? "published" : "saved as hidden"}.`, listing: listingJson(row) });
  } catch (error) {
    discardUpload(req);
    throw error;
  }
}

export async function updateListing(req, res) {
  try {
    const old = await ownListing(req, res);
    if (!old) return;
    const { data, errors } = checkStayForm(req.body || {}, req.file, false);
    if (data.destId && !errors.destId && !(await Destination.findById(data.destId))) errors.destId = "Choose a destination from the list.";
    if (hasErrors(errors)) {
      discardUpload(req);
      return res.status(400).json({ error: "Please correct the highlighted fields.", fields: errors });
    }
    data.image = req.file ? UPLOADS_URL + req.file.filename : old.image;
    await Accommodation.update(old.acc_id, data);
    if (req.body.status === "hidden" || req.body.status === "published") await Accommodation.setStatus(old.acc_id, req.body.status);
    if (req.file) deleteUploadedImage(old.image);
    await audit(req, "listing.updated", "listing", old.acc_id);
    const [row] = (await Accommodation.findByProvider(req.user.user_id)).filter((one) => one.acc_id === old.acc_id);
    res.json({ message: `"${data.name}" was saved.`, listing: listingJson(row) });
  } catch (error) {
    discardUpload(req);
    throw error;
  }
}

export async function deleteListing(req, res) {
  const old = await ownListing(req, res);
  if (!old) return;
  try {
    await Accommodation.deleteById(old.acc_id);
  } catch (error) {
    if (error.code === "ER_ROW_IS_REFERENCED_2") {
      await Accommodation.setStatus(old.acc_id, "hidden");
      return res.status(409).json({ error: `"${old.name}" has bookings, so it can't be deleted. It was hidden instead.` });
    }
    throw error;
  }
  deleteUploadedImage(old.image);
  await audit(req, "listing.deleted", "listing", old.acc_id, { name: old.name });
  res.json({ message: `"${old.name}" was deleted.` });
}

export async function listBookings(req, res) {
  const { data, errors } = checkBookingFilters(req.query);
  if (hasErrors(errors)) return res.status(400).json({ error: "Some list values are wrong.", fields: errors });
  const { rows, total } = await Booking.findAll({ ...data, providerId: req.user.user_id });
  res.json({
    bookings: rows.map((row) => bookingJson(row, true)),
    pagination: { page: data.page, limit: data.limit, total, totalPages: Math.ceil(total / data.limit) },
  });
}

export async function decideBooking(req, res) {
  const id = readId(req.params.id);
  if (!id) return res.status(400).json({ error: "The booking id must be a whole number." });
  const { data, errors } = checkBookingStatus(req.body || {});
  if (hasErrors(errors)) return res.status(400).json({ error: "Please correct the highlighted fields.", fields: errors });
  if (data.status === "cancelled") return res.status(403).json({ error: "Reject a pending request instead. To cancel a confirmed booking, contact EasyTrip." });
  const [status, body] = await decide(id, data, { userId: req.user.user_id, isAdmin: false }, req);
  res.status(status).json(body);
}

export async function getWallet(req, res) {
  const [wallet, transactions, summary, withdrawals] = await Promise.all([
    Wallet.getWallet(req.user.user_id),
    Wallet.findTransactions(req.user.user_id, 100),
    Wallet.earningsSummary(req.user.user_id),
    Wallet.findWithdrawals({ providerId: req.user.user_id, page: 1, limit: 50 }),
  ]);
  res.json({
    wallet: walletJson(wallet),
    summary: {
      bookings: summary.bookings, awaiting: Number(summary.awaiting || 0), upcoming: Number(summary.upcoming || 0),
      completed: Number(summary.completed || 0), confirmedRevenue: Number(summary.confirmed_revenue),
    },
    transactions: transactions.map((row) => ({
      id: row.transaction_id, reference: row.reference, type: row.type,
      pendingChange: Number(row.pending_change), availableChange: Number(row.available_change), reservedChange: Number(row.reserved_change),
      pendingAfter: Number(row.pending_after), availableAfter: Number(row.available_after), reservedAfter: Number(row.reserved_after),
      bookingReference: row.booking_reference, withdrawalReference: row.withdrawal_reference, note: row.note, createdAt: row.created_at,
    })),
    withdrawals: withdrawals.rows.map(withdrawalJson),
  });
}

export async function requestWithdrawal(req, res) {
  const { data, errors } = checkWithdrawal(req.body || {});
  if (hasErrors(errors)) return res.status(400).json({ error: "Please correct the highlighted fields.", fields: errors });
  const result = await Wallet.requestWithdrawal(req.user.user_id, data);
  if (result.problem === "insufficient") {
    return res.status(409).json({
      error: "Please correct the highlighted fields.",
      fields: { amount: `You can withdraw ${money(result.available)} at most (your available balance).` },
    });
  }
  const withdrawal = await Wallet.findWithdrawal(result.withdrawalId);
  await audit(req, "withdrawal.requested", "withdrawal", result.withdrawalId, { reference: result.reference, amount: data.amount });
  notices.withdrawalRequested(req.user, withdrawal);
  res.status(201).json({
    message: `Your withdrawal request ${result.reference} for ${money(data.amount)} was received and is awaiting review. ` +
      "The amount is reserved from your available balance. This is not a payment yet: we will email you when the money has been sent.",
    withdrawal: withdrawalJson(withdrawal),
  });
}

export async function cancelWithdrawal(req, res) {
  const id = readId(req.params.id);
  if (!id) return res.status(400).json({ error: "The withdrawal id must be a whole number." });
  const result = await Wallet.changeWithdrawal(id, "cancelled", { userId: req.user.user_id, isAdmin: false });
  if (result.problem === "not-found") return res.status(404).json({ error: "This withdrawal request does not exist." });
  if (result.problem === "not-allowed") return res.status(409).json({ error: `A ${result.status.replace("_", " ")} withdrawal can't be cancelled.` });
  await audit(req, "withdrawal.cancelled", "withdrawal", id, { reference: result.withdrawal.reference });
  notices.withdrawalClosed(req.user, result.withdrawal, "cancelled");
  res.json({ message: `Withdrawal ${result.withdrawal.reference} was cancelled; the amount is available again.`, withdrawal: withdrawalJson(result.withdrawal) });
}

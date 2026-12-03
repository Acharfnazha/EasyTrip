import { readText, readPositiveInt } from "./common.js";

export const MAX_CHANGE = 10000;
export const MAX_CREDIT = 100000;
const NOTE_MAX = 255;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

export function checkCreditChange(body) {
  const data = {
    action: readText(body.action),
    amount: readText(typeof body.amount === "number" ? String(body.amount) : body.amount),
    note: readText(body.note).replace(/\s+/g, " "),
    externalReference: readText(body.externalReference).replace(/\s+/g, " "),
    idempotencyKey: readText(body.idempotencyKey),
  };
  const errors = {};

  if (data.action !== "add" && data.action !== "remove") errors.action = "Choose to add or to remove credit.";
  if (data.externalReference.length > 100) errors.externalReference = "The payment reference must be 100 characters or fewer.";
  if (data.idempotencyKey && !/^[A-Za-z0-9-]{8,64}$/.test(data.idempotencyKey)) errors.idempotencyKey = "Invalid request key.";

  if (!/^[0-9]{1,6}(\.[0-9]{1,2})?$/.test(data.amount)) {
    errors.amount = "Enter an amount like 200 or 49.99.";
  } else if (Number(data.amount) <= 0) {
    errors.amount = "The amount must be more than 0.";
  } else if (Number(data.amount) > MAX_CHANGE) {
    errors.amount = `One change can be $${MAX_CHANGE.toLocaleString("en-US")} at most.`;
  }

  if (data.note.length > NOTE_MAX) errors.note = `The note must be ${NOTE_MAX} characters or fewer.`;

  return { data, errors };
}

const LEDGER_TYPES = ["top_up", "deduction", "booking", "ticket", "refund"];

export function checkLedgerFilters(query) {
  const data = {
    type: readText(query.type),
    search: readText(query.q),
    from: readText(query.from),
    to: readText(query.to),
    page: query.page === undefined ? 1 : readPositiveInt(query.page),
    limit: query.limit === undefined ? 20 : readPositiveInt(query.limit),
  };
  const errors = {};
  if (data.type && !LEDGER_TYPES.includes(data.type)) errors.type = "type must be one of: " + LEDGER_TYPES.join(", ") + ".";
  if (data.search.length > 100) errors.q = "q must be 100 characters or fewer.";
  for (const key of ["from", "to"]) {
    if (data[key] && !/^\d{4}-\d{2}-\d{2}$/.test(data[key])) errors[key] = `${key} must be a date like 2026-11-28.`;
  }
  if (data.page === null) errors.page = "page must be a whole number of 1 or more.";
  if (data.limit === null || data.limit > MAX_LIMIT) errors.limit = "limit must be a whole number from 1 to " + MAX_LIMIT + ".";
  return { data, errors };
}

export function checkUserFilters(query) {
  const data = {
    role: readText(query.role),
    status: readText(query.status),
    idStatus: readText(query.idStatus),
    search: readText(query.q),
    page: query.page === undefined ? 1 : readPositiveInt(query.page),
    limit: query.limit === undefined ? DEFAULT_LIMIT : readPositiveInt(query.limit),
  };
  const errors = {};

  if (data.role && !["customer", "provider", "admin"].includes(data.role)) errors.role = "role must be customer, provider or admin.";
  if (data.status && !["active", "suspended"].includes(data.status)) errors.status = "status must be active or suspended.";
  if (data.idStatus && !["none", "unverified", "processing", "pending", "info_required", "verified", "rejected"].includes(data.idStatus)) {
    errors.idStatus = "Unknown identity status.";
  }
  if (data.search.length > 100) errors.q = "q must be 100 characters or fewer.";
  if (data.page === null) errors.page = "page must be a whole number of 1 or more.";
  if (data.limit === null || data.limit > MAX_LIMIT) {
    errors.limit = "limit must be a whole number from 1 to " + MAX_LIMIT + ".";
  }

  return { data, errors };
}

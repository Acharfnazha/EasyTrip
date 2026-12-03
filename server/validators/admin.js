import { readText, readPositiveInt } from "./common.js";

export const VERIFICATION_STATUSES = ["unverified", "processing", "pending", "info_required", "verified", "rejected"];
export const ROLES = ["customer", "provider", "admin"];
export const SEASONS = ["winter", "spring", "summer", "autumn"];

const NOTE_MAX = 255;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

function readPage(query, data, errors) {
  data.page = query.page === undefined ? 1 : readPositiveInt(query.page);
  data.limit = query.limit === undefined ? DEFAULT_LIMIT : readPositiveInt(query.limit);
  if (data.page === null) errors.page = "page must be a whole number of 1 or more.";
  if (data.limit === null || data.limit > MAX_LIMIT) {
    errors.limit = "limit must be a whole number from 1 to " + MAX_LIMIT + ".";
  }
}

export function checkVerificationFilters(query) {
  const data = { status: readText(query.status), search: readText(query.q) };
  const errors = {};
  if (data.status && !VERIFICATION_STATUSES.includes(data.status)) {
    errors.status = "status must be one of: " + VERIFICATION_STATUSES.join(", ") + ".";
  }
  if (data.search.length > 100) errors.q = "q must be 100 characters or fewer.";
  readPage(query, data, errors);
  return { data, errors };
}

export function checkVerificationDecision(body) {
  const data = {
    decision: readText(body.decision),
    note: readText(body.note).replace(/\s+/g, " "),
  };
  const errors = {};
  if (!["approve", "reject", "request_info"].includes(data.decision)) {
    errors.decision = "Choose to approve, to reject, or to ask for more information.";
  }
  if ((data.decision === "reject" || data.decision === "request_info") && !data.note) {
    errors.note = "Say why, so the customer knows what to fix (for example: the document isn't readable in the selfie).";
  }
  if (data.note.length > NOTE_MAX) errors.note = `The note must be ${NOTE_MAX} characters or fewer.`;
  return { data, errors };
}

export function checkRoleChange(body) {
  const data = { role: readText(body.role) };
  const errors = {};
  if (!ROLES.includes(data.role)) errors.role = "role must be customer, provider or admin.";
  return { data, errors };
}

export function checkDestination(body) {
  const data = {
    name: readText(body.name).replace(/\s+/g, " "),
    country: readText(body.country).replace(/\s+/g, " "),
    season: readText(body.season),
  };
  const errors = {};
  if (!data.name) errors.name = "Enter the place's name, like Faraya or Paris.";
  else if (data.name.length > 80) errors.name = "The name must be 80 characters or fewer.";
  if (!data.country) errors.country = "Enter the country.";
  else if (data.country.length > 60) errors.country = "The country must be 60 characters or fewer.";
  if (!SEASONS.includes(data.season)) errors.season = "Choose a season.";
  return { data, errors };
}

import { readText, readPositiveInt, isRealDate, isoDate, today } from "./common.js";

export const STATUSES = ["pending", "confirmed", "rejected", "cancelled", "completed", "refunded"];
export const STAY_TYPES = ["hotel", "chalet"];
const REQUESTS_MAX = 500;

export const MAX_NIGHTS = 30;
const MAX_TRAVELERS = 9;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

export function nightsBetween(startDate, endDate) {
  const day = 24 * 60 * 60 * 1000;
  return Math.round((Date.parse(endDate + "T00:00:00Z") - Date.parse(startDate + "T00:00:00Z")) / day);
}

export function lastStartDate() {
  const date = new Date();
  date.setFullYear(date.getFullYear() + 1);
  return isoDate(date);
}

export function checkBooking(body) {
  const data = {
    accId: readPositiveInt(String(body.accId ?? "")),
    startDate: readText(body.startDate),
    endDate: readText(body.endDate),
    travelers: readPositiveInt(String(body.travelers ?? "")),
    specialRequests: readText(body.specialRequests).replace(/\s+/g, " "),
    nights: 0,
  };
  const errors = {};

  if (!data.accId) errors.accId = "Choose a stay.";

  if (!isRealDate(data.startDate)) errors.startDate = "Choose your check-in date.";
  else if (data.startDate < today()) errors.startDate = "The check-in date can't be in the past.";
  else if (data.startDate > lastStartDate()) errors.startDate = "The check-in date must be within one year from today.";

  if (!isRealDate(data.endDate)) errors.endDate = "Choose your check-out date.";
  else if (!errors.startDate) {
    data.nights = nightsBetween(data.startDate, data.endDate);
    if (data.nights < 1) errors.endDate = "The check-out date must be after the check-in date.";
    else if (data.nights > MAX_NIGHTS) errors.endDate = `A stay can be ${MAX_NIGHTS} nights at most.`;
  }

  if (!data.travelers || data.travelers > MAX_TRAVELERS) {
    errors.travelers = `Choose from 1 to ${MAX_TRAVELERS} travelers.`;
  }
  if (data.specialRequests.length > REQUESTS_MAX) {
    errors.specialRequests = `Special requests can be ${REQUESTS_MAX} characters at most.`;
  }

  return { data, errors };
}

export function checkBookingFilters(query) {
  const data = {
    status: readText(query.status),
    type: readText(query.type),
    search: readText(query.q),
    page: query.page === undefined ? 1 : readPositiveInt(query.page),
    limit: query.limit === undefined ? DEFAULT_LIMIT : readPositiveInt(query.limit),
  };
  const errors = {};

  if (data.status && !STATUSES.includes(data.status)) {
    errors.status = "status must be one of: " + STATUSES.join(", ") + ".";
  }
  if (data.type && !STAY_TYPES.includes(data.type)) errors.type = "type must be hotel or chalet.";
  if (data.search.length > 100) errors.q = "q must be 100 characters or fewer.";
  if (data.page === null) errors.page = "page must be a whole number of 1 or more.";
  if (data.limit === null || data.limit > MAX_LIMIT) {
    errors.limit = "limit must be a whole number from 1 to " + MAX_LIMIT + ".";
  }

  return { data, errors };
}

export function checkBookingStatus(body) {
  const data = { status: readText(body.status), note: readText(body.note).replace(/\s+/g, " ") };
  const errors = {};
  if (!["confirmed", "rejected", "cancelled"].includes(data.status)) {
    errors.status = "status must be confirmed, rejected or cancelled.";
  }
  if (data.status === "rejected" && !data.note) errors.note = "Say why the request can't be accepted (it is sent to the customer).";
  if (data.note.length > 255) errors.note = "The note must be 255 characters or fewer.";
  return { data, errors };
}

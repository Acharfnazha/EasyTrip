import { readText, readPositiveInt, isRealDate, isoDate, today } from "./common.js";
import { FARES } from "../utils/fares.js";
import { STATUSES } from "./bookings.js";

export const TYPES = ["flight", "bus", "train"];
const TRIP_TYPES = ["round", "oneway"];

const PLACE_MAX = 80;
const MAX_TRAVELERS = 9;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

function plainPlace(text) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim().toLowerCase();
}

function lastDepartDate() {
  const date = new Date();
  date.setFullYear(date.getFullYear() + 1);
  return isoDate(date);
}

export function checkTicket(body) {
  const data = {
    type: readText(body.type),
    origin: readText(body.origin).replace(/\s+/g, " "),
    destination: readText(body.destination).replace(/\s+/g, " "),
    tripType: readText(body.tripType),
    departDate: readText(body.departDate),
    returnDate: readText(body.returnDate),
    travelers: readPositiveInt(String(body.travelers ?? "")),
    seatClass: readText(body.seatClass),
  };
  const errors = {};

  if (!TYPES.includes(data.type)) errors.type = "Choose a flight, a bus or a train.";

  if (!data.origin) errors.origin = "Enter where you are leaving from.";
  else if (data.origin.length > PLACE_MAX) errors.origin = `This must be ${PLACE_MAX} characters or fewer.`;

  if (!data.destination) errors.destination = "Enter where you are going.";
  else if (data.destination.length > PLACE_MAX) errors.destination = `This must be ${PLACE_MAX} characters or fewer.`;
  else if (data.origin && plainPlace(data.origin) === plainPlace(data.destination)) {
    errors.destination = "Choose a destination that is different from where you are leaving from.";
  }

  if (!TRIP_TYPES.includes(data.tripType)) errors.tripType = "Choose round trip or one way.";

  if (!isRealDate(data.departDate)) errors.departDate = "Choose a departure date.";
  else if (data.departDate < today()) errors.departDate = "The departure date can't be in the past.";
  else if (data.departDate > lastDepartDate()) errors.departDate = "The departure date must be within one year from today.";

  if (data.tripType === "oneway") {
    data.returnDate = null;
  } else if (!isRealDate(data.returnDate)) {
    errors.returnDate = "Choose a return date, or switch to a one-way trip.";
  } else if (isRealDate(data.departDate) && data.returnDate < data.departDate) {
    errors.returnDate = "The return date must be on or after the departure date.";
  }

  if (!data.travelers || data.travelers > MAX_TRAVELERS) {
    errors.travelers = `Choose from 1 to ${MAX_TRAVELERS} travelers.`;
  }

  if (!errors.type && !Object.hasOwn(FARES[data.type], data.seatClass)) {
    errors.seatClass = "Choose a class for this transport.";
  }

  return { data, errors };
}

export function checkTicketFilters(query) {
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
  if (data.type && !TYPES.includes(data.type)) {
    errors.type = "type must be one of: " + TYPES.join(", ") + ".";
  }
  if (data.search.length > 100) errors.q = "q must be 100 characters or fewer.";
  if (data.page === null) errors.page = "page must be a whole number of 1 or more.";
  if (data.limit === null || data.limit > MAX_LIMIT) {
    errors.limit = "limit must be a whole number from 1 to " + MAX_LIMIT + ".";
  }

  return { data, errors };
}

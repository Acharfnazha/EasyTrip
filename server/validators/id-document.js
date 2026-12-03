import { states } from "mrz";
import { readText, isoDate, today, isRealDate } from "./common.js";

export { today, isRealDate };
import { westernDigits } from "../utils/printed-text.js";

export const DOCUMENT_TYPES = {
  passport: "passport",
  id_card: "ID card",
  driving_licence: "driving licence",
};

const NAME_FORMAT = /^[\p{L}][\p{L}\p{M} '-]*$/u;
const NAME_MAX = 50;

export const MIN_AGE = 18;
const MAX_AGE = 120;
const MAX_YEARS_VALID = 30;

export function yearsFromToday(years) {
  const now = new Date();
  const date = new Date(now.getFullYear() + years, now.getMonth(), 1);
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(now.getDate(), lastDay));
  return isoDate(date);
}

export function normaliseName(text) {
  return readText(text).normalize("NFC").replace(/\s+/g, " ").toUpperCase();
}

export function readDocumentType(value) {
  const type = readText(value);
  return Object.hasOwn(DOCUMENT_TYPES, type) ? type : "";
}

export function checkDocumentDetails(body, documentType) {
  const label = DOCUMENT_TYPES[documentType];
  const hasNationality = documentType !== "driving_licence";
  const noExpiry = body.noExpiry === true;
  const data = {
    surname: normaliseName(body.surname),
    givenNames: normaliseName(body.givenNames),
    documentNumber: westernDigits(readText(body.documentNumber)).toUpperCase().replace(/[\s-]+/g, ""),
    issuingCountry: readText(body.issuingCountry).toUpperCase(),
    nationality: hasNationality ? readText(body.nationality).toUpperCase() : "",
    dateOfBirth: westernDigits(readText(body.dateOfBirth)),
    expiryDate: noExpiry ? "" : westernDigits(readText(body.expiryDate)),
    issueDate: westernDigits(readText(body.issueDate)),
  };
  const errors = {};
  if (data.issueDate) {
    if (!isRealDate(data.issueDate)) errors.issueDate = "Enter the issue date as a full date, or leave it empty.";
    else if (data.issueDate > today()) errors.issueDate = "The issue date can't be in the future.";
    else if (isRealDate(data.dateOfBirth) && data.issueDate <= data.dateOfBirth) errors.issueDate = "The issue date must be after the date of birth.";
    else if (isRealDate(data.expiryDate) && data.issueDate >= data.expiryDate) errors.issueDate = "The issue date must be before the expiry date.";
  }

  if (!data.surname) errors.surname = `Enter the surname as written on the ${label}.`;
  else if (data.surname.length > NAME_MAX || !NAME_FORMAT.test(data.surname)) {
    errors.surname = `Use letters, spaces, hyphens or apostrophes only (${NAME_MAX} characters at most).`;
  }

  if (data.givenNames && (data.givenNames.length > NAME_MAX || !NAME_FORMAT.test(data.givenNames))) {
    errors.givenNames = `Use letters, spaces, hyphens or apostrophes only (${NAME_MAX} characters at most).`;
  }

  const maxLength = documentType === "passport" ? 9 : 20;
  if (!data.documentNumber) errors.documentNumber = `Enter the ${label} number.`;
  else if (!new RegExp(`^[A-Z0-9]{1,${maxLength}}$`).test(data.documentNumber)) {
    errors.documentNumber = `A ${label} number has 1 to ${maxLength} letters and numbers.`;
  }

  if (!data.issuingCountry) {
    errors.issuingCountry = `Enter the 3-letter code of the country that issued the ${label}, for example LBN.`;
  } else if (!/^[A-Z]{3}$/.test(data.issuingCountry) || !states[data.issuingCountry]) {
    errors.issuingCountry = "This is not a recognised 3-letter country code (for example LBN or FRA).";
  }

  if (hasNationality) {
    if (!data.nationality) errors.nationality = "Enter the 3-letter nationality code, for example LBN.";
    else if (!/^[A-Z]{3}$/.test(data.nationality) || !states[data.nationality]) {
      errors.nationality = "This is not a recognised 3-letter nationality code (for example LBN or FRA).";
    }
  }

  const now = today();
  if (!isRealDate(data.dateOfBirth)) errors.dateOfBirth = "Enter the date of birth.";
  else if (data.dateOfBirth >= now) errors.dateOfBirth = "The date of birth must be in the past.";
  else if (data.dateOfBirth > yearsFromToday(-MIN_AGE)) {
    errors.dateOfBirth = `You must be at least ${MIN_AGE} years old to verify your account. Check the date of birth.`;
  } else if (data.dateOfBirth < yearsFromToday(-MAX_AGE)) errors.dateOfBirth = "Check the year of birth.";

  if (noExpiry) {
    if (documentType === "passport") errors.expiryDate = "A passport always has an expiry date. Enter it.";
  } else if (!isRealDate(data.expiryDate)) {
    errors.expiryDate = documentType === "passport"
      ? "Enter the expiry date."
      : `Enter the expiry date, or choose "No expiry date" if your ${label} has none.`;
  } else if (data.expiryDate < now) errors.expiryDate = `This ${label} has expired, so it can't be saved.`;
  else if (data.expiryDate > yearsFromToday(MAX_YEARS_VALID)) {
    errors.expiryDate = `Check the expiry year: no ${label} is valid for more than ${MAX_YEARS_VALID} years.`;
  }
  else if (!errors.dateOfBirth && data.expiryDate <= data.dateOfBirth) {
    errors.expiryDate = "The expiry date must be after the date of birth.";
  }

  return { data, errors };
}

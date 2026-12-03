import { parsePhoneNumberFromString } from "libphonenumber-js/max";
import { readText, readPositiveInt } from "./common.js";
import { CATEGORIES } from "../models/provider.js";

const clean = (value) => readText(value).replace(/\s+/g, " ");

export function normalisePhone(phone, country) {
  const text = readText(phone);
  if (!text) return { error: "Enter a phone number, with its country code (for example +961 3 123 456)." };
  const parsed = parsePhoneNumberFromString(text, /^[A-Z]{2}$/.test(country || "") ? country : undefined);
  if (!parsed || !parsed.isValid()) {
    return { error: "This phone number isn't valid. Include the country code, for example +961 3 123 456." };
  }
  return { e164: parsed.number, country: parsed.country || null, international: parsed.formatInternational() };
}

export function checkProviderProfile(body) {
  const data = {
    legalName: clean(body.legalName),
    businessName: clean(body.businessName),
    category: readText(body.category),
    location: clean(body.location),
    description: readText(body.description).trim(),
    extraInfo: readText(body.extraInfo).trim(),
    submit: body.submit === true,
    phone: "",
    phoneCountry: null,
  };
  const errors = {};
  if (!data.legalName) errors.legalName = "Enter your full legal name, as on your identity document.";
  else if (data.legalName.length > 120) errors.legalName = "120 characters at most.";
  if (!data.businessName) errors.businessName = "Enter the name of your business or service.";
  else if (data.businessName.length > 120) errors.businessName = "120 characters at most.";
  if (!CATEGORIES.includes(data.category)) errors.category = "Choose a business category.";
  if (!data.location) errors.location = "Enter where your business is (city and country).";
  else if (data.location.length > 160) errors.location = "160 characters at most.";
  if (data.description.length < 30) errors.description = "Describe the services you plan to offer (30 characters at least).";
  else if (data.description.length > 2000) errors.description = "2000 characters at most.";
  if (data.extraInfo.length > 2000) errors.extraInfo = "2000 characters at most.";
  const phone = normalisePhone(body.phone, readText(body.phoneCountry).toUpperCase());
  if (phone.error) errors.phone = phone.error;
  else {
    data.phone = phone.e164;
    data.phoneCountry = phone.country;
  }
  return { data, errors };
}

export function checkProviderDecision(body) {
  const data = { decision: readText(body.decision), note: clean(body.note) };
  const errors = {};
  if (!["approve", "reject", "request_info", "suspend"].includes(data.decision)) errors.decision = "Choose a decision.";
  if (data.decision !== "approve" && !data.note) errors.note = "Write the reason or what is needed: it is emailed to the applicant.";
  if (data.note.length > 500) errors.note = "500 characters at most.";
  return { data, errors };
}

const PAYOUT_METHODS = ["bank_transfer", "cash_pickup", "money_transfer", "other"];
export const MIN_WITHDRAWAL = 10;
export const MAX_WITHDRAWAL = 50000;

export function checkWithdrawal(body) {
  const data = {
    amount: readText(typeof body.amount === "number" ? String(body.amount) : body.amount),
    payoutMethod: readText(body.payoutMethod),
    payoutDetails: clean(body.payoutDetails),
    note: clean(body.note),
  };
  const errors = {};
  if (!/^[0-9]{1,6}(\.[0-9]{1,2})?$/.test(data.amount)) errors.amount = "Enter an amount like 250 or 99.50.";
  else if (Number(data.amount) < MIN_WITHDRAWAL) errors.amount = `The minimum withdrawal is ${MIN_WITHDRAWAL} USD.`;
  else if (Number(data.amount) > MAX_WITHDRAWAL) errors.amount = `One withdrawal can be ${MAX_WITHDRAWAL} USD at most.`;
  if (!PAYOUT_METHODS.includes(data.payoutMethod)) errors.payoutMethod = "Choose how you want to be paid.";
  if (!data.payoutDetails) errors.payoutDetails = "Enter where to send the money (for example the bank name and IBAN, or the transfer recipient).";
  else if (data.payoutDetails.length > 255) errors.payoutDetails = "255 characters at most.";
  if (data.note.length > 500) errors.note = "500 characters at most.";
  if (data.amount && !errors.amount) data.amount = Number(data.amount).toFixed(2);
  return { data, errors };
}

export function checkWithdrawalChange(body) {
  const data = { status: readText(body.status), note: clean(body.note), externalReference: clean(body.externalReference) };
  const errors = {};
  if (!["under_review", "approved", "processing", "completed", "rejected"].includes(data.status)) errors.status = "Choose a valid status.";
  if (data.status === "completed" && !data.externalReference) {
    errors.externalReference = "Enter the payment reference of the transfer you made (bank or money-transfer receipt number).";
  }
  if (data.status === "rejected" && !data.note) errors.note = "Write the reason: it is emailed to the provider.";
  if (data.note.length > 500) errors.note = "500 characters at most.";
  if (data.externalReference.length > 100) errors.externalReference = "100 characters at most.";
  return { data, errors };
}

export function readId(value) {
  return readPositiveInt(value);
}

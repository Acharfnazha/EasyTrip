import { EMAIL_FORMAT, readText } from "./common.js";

function readPassword(value) {
  return typeof value === "string" ? value : "";
}

export function checkRegistration(body) {
  const data = {
    firstName: readText(body.firstName),
    lastName: readText(body.lastName),
    email: readText(body.email).toLowerCase(),
    password: readPassword(body.password),
    accountType: readText(body.accountType) === "provider" ? "provider" : "customer",
  };
  const errors = {};
  if (body.accountType !== undefined && !["customer", "provider"].includes(readText(body.accountType))) {
    errors.accountType = "Choose a traveler or a service provider account.";
  }

  if (!data.firstName) errors.firstName = "Enter your first name.";
  else if (data.firstName.length > 50) errors.firstName = "Your first name must be 50 characters or fewer.";

  if (!data.lastName) errors.lastName = "Enter your last name.";
  else if (data.lastName.length > 50) errors.lastName = "Your last name must be 50 characters or fewer.";

  if (!data.email) errors.email = "Enter your email address.";
  else if (data.email.length > 190 || !EMAIL_FORMAT.test(data.email)) {
    errors.email = "Enter an email address in the format name@example.com.";
  }

  const passwordProblem = checkNewPassword(data.password);
  if (passwordProblem) errors.password = passwordProblem;

  return { data, errors };
}

export function checkNewPassword(password) {
  if (!password) return "Enter a password.";
  if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
    return "Use at least 8 characters, with a letter and a number.";
  }
  if (/^(admin|password|easytrip|customer|qwerty)[@#!_.-]?\d{0,6}$/i.test(password) || /^12345678\d*$/.test(password)) {
    return "This password is too common. Choose another one.";
  }
  if (Buffer.byteLength(password) > 72) return "Your password is too long. Use 72 characters or fewer.";
  return "";
}

export function readEmail(body) {
  const email = readText(body.email).toLowerCase();
  return email.length <= 190 && EMAIL_FORMAT.test(email) ? email : "";
}

export function readPasswordField(body) {
  return readPassword(body.password);
}

export function readLoginCode(body) {
  const code = readText(body.code).replace(/\s/g, "");
  return /^[0-9]{6}$/.test(code) ? code : "";
}

export function checkLogin(body) {
  const data = {
    email: readText(body.email).toLowerCase(),
    password: readPassword(body.password),
  };
  const errors = {};
  if (!data.email) errors.email = "Enter your email address.";
  if (!data.password) errors.password = "Enter your password.";
  return { data, errors };
}

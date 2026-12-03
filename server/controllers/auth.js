import bcrypt from "bcryptjs";
import config from "../config.js";
import * as User from "../models/user.js";
import {
  checkRegistration, checkLogin, readLoginCode, checkNewPassword, readEmail, readPasswordField,
} from "../validators/auth.js";
import { hasErrors } from "../validators/common.js";
import { emailIsSetUp, canGetEmail } from "../utils/mailer.js";
import { sendNow } from "../utils/outbox.js";
import { write as writeEmail } from "../utils/notices.js";
import { audit } from "../utils/audit.js";
import {
  CODE_MINUTES, MAX_WRONG_CODES, MAX_CODES_SENT, RESEND_WAIT_SECONDS,
  createCode, fingerprint, sameFingerprint, maskEmail,
} from "../utils/login-code.js";

const BCRYPT_ROUNDS = 12;
const SESSION_COOKIE = "connect.sid";
const ADMIN_SESSION_MS = 60 * 60 * 1000;

const CODE_NOT_SENT = "We couldn't send your code by email. Please try again in a moment.";
const LOG_IN_AGAIN = "Log in again to get a new code.";
const SUSPENDED = "This account is suspended. Please contact EasyTrip support.";

export function publicUser(user) {
  return {
    id: user.user_id,
    firstName: user.first_name,
    lastName: user.last_name,
    email: user.email,
    role: user.role,
    status: user.status,
    emailVerified: Boolean(user.email_verified_at),
    credit: Number(user.credit),
    idStatus: user.id_status === undefined ? null : user.id_status,
    idVerified: Boolean(user.id_verified),
    providerStatus: user.provider_status || null,
    verificationRequired: config.requireVerifiedId,
    createdAt: user.created_at,
  };
}

function newSession(req) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => (error ? reject(error) : resolve()));
  });
}

function saveSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save((error) => (error ? reject(error) : resolve()));
  });
}

async function deliverCode(user, code, purpose = "login") {
  const reachable = emailIsSetUp && canGetEmail(user.email);
  if (!config.isProduction && (!reachable || (user.role !== "admin" && process.env.PRINT_LOGIN_CODES === "true"))) {
    console.log(`${purpose === "reset" ? "Password reset code" : "Login code"} for ${user.email}: ${code}`);
  }
  if (!reachable) return !config.isProduction;
  const [[to, notice, options]] = writeEmail.verificationCode(user, code, CODE_MINUTES, purpose);
  const sent = await sendNow(to, notice, options);
  if (!sent) console.error("A verification code email could not be sent.");
  return sent;
}

function codeStep(pending) {
  const waited = Math.floor((Date.now() - pending.sentAt) / 1000);
  return { email: pending.email, sentByEmail: pending.sentByEmail, resendIn: Math.max(RESEND_WAIT_SECONDS - waited, 0) };
}

export async function startCodeStep(req, user) {
  await newSession(req);
  const code = createCode();
  if (!(await deliverCode(user, code))) return null;
  req.session.pendingLogin = {
    userId: user.user_id,
    email: maskEmail(user.email),
    sentByEmail: emailIsSetUp && canGetEmail(user.email),
    codeHash: fingerprint(code),
    expiresAt: Date.now() + CODE_MINUTES * 60 * 1000,
    wrongCodes: 0,
    codesSent: 1,
    sentAt: Date.now(),
  };
  await saveSession(req);
  return codeStep(req.session.pendingLogin);
}

export async function register(req, res) {
  const { data, errors } = checkRegistration(req.body || {});
  if (hasErrors(errors)) {
    return res.status(400).json({ error: "Please correct the highlighted fields.", fields: errors });
  }
  const emailTaken = {
    error: "Please correct the highlighted fields.",
    fields: { email: "This email is already registered. Log in instead." },
  };
  if (await User.emailExists(data.email)) return res.status(409).json(emailTaken);

  const passwordHash = await bcrypt.hash(data.password, BCRYPT_ROUNDS);
  let userId;
  try {
    userId = await User.create(data.firstName, data.lastName, data.email, passwordHash, data.accountType);
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") return res.status(409).json(emailTaken);
    throw error;
  }
  await audit(req, "account.register", "user", userId, { accountType: data.accountType });

  const user = await User.findById(userId);
  const step = await startCodeStep(req, user);
  if (!step) {
    return res.status(201).json({ message: "Your account was created. Log in to receive your verification code." });
  }
  res.status(201).json({ message: "Your account was created. Enter the code we emailed you to verify your email.", needsCode: true, ...step });
}

export async function login(req, res) {
  const { data, errors } = checkLogin(req.body || {});
  if (hasErrors(errors)) {
    return res.status(400).json({ error: "Enter your email and password.", fields: errors });
  }

  const user = await User.findByEmailWithPassword(data.email);
  if (user && user.is_locked) {
    return res.status(429).json({ error: `Too many wrong passwords. This account is locked for ${User.LOCK_MINUTES} minutes. You can also reset your password.` });
  }
  const passwordMatches = Boolean(user && user.password_hash && (await bcrypt.compare(data.password, user.password_hash)));
  if (!passwordMatches) {
    if (user && user.password_hash) {
      await User.recordFailedLogin(user.user_id);
      if (user.role === "admin") await audit(req, "auth.admin_password_failed", "user", user.user_id);
    }
    return res.status(401).json({ error: "Wrong email or password." });
  }
  if (user.status !== "active") return res.status(403).json({ error: SUSPENDED, code: "suspended" });

  const step = await startCodeStep(req, user);
  if (!step) return res.status(502).json({ error: CODE_NOT_SENT });
  res.json({ needsCode: true, ...step });
}

export function getPendingCode(req, res) {
  const pending = req.session.pendingLogin;
  res.json({ pending: pending ? codeStep(pending) : null });
}

export async function verifyCode(req, res) {
  const pending = req.session.pendingLogin;
  if (!pending) return res.status(401).json({ error: LOG_IN_AGAIN, restart: true });

  const code = readLoginCode(req.body || {});
  if (!code) {
    return res.status(400).json({ error: "Please correct the code.", fields: { code: "Enter the 6-digit code from the email." } });
  }
  if (Date.now() > pending.expiresAt) {
    return res.status(401).json({ error: "Please correct the code.", fields: { code: 'This code has expired. Choose "Send a new code".' } });
  }
  if (!sameFingerprint(fingerprint(code), pending.codeHash)) {
    pending.wrongCodes += 1;
    if (pending.wrongCodes >= MAX_WRONG_CODES) {
      delete req.session.pendingLogin;
      return res.status(401).json({ error: "Too many wrong codes. " + LOG_IN_AGAIN, restart: true });
    }
    const left = MAX_WRONG_CODES - pending.wrongCodes;
    return res.status(401).json({
      error: "Please correct the code.",
      fields: { code: `That code isn't right. You have ${left} more ${left === 1 ? "try" : "tries"}.` },
    });
  }

  const user = await User.findById(pending.userId);
  if (!user) {
    delete req.session.pendingLogin;
    return res.status(401).json({ error: LOG_IN_AGAIN, restart: true });
  }
  if (user.status !== "active") {
    delete req.session.pendingLogin;
    return res.status(403).json({ error: SUSPENDED, code: "suspended", restart: true });
  }

  await newSession(req);
  req.session.userId = user.user_id;
  if (user.role === "admin") req.session.cookie.maxAge = ADMIN_SESSION_MS;
  await saveSession(req);
  await User.recordLogin(user.user_id);
  if (user.role === "admin") await audit({ user, ip: req.ip }, "auth.admin_login", "user", user.user_id);
  res.json({ user: publicUser(await User.findById(user.user_id)) });
}

export async function resendCode(req, res) {
  const pending = req.session.pendingLogin;
  if (!pending) return res.status(401).json({ error: LOG_IN_AGAIN, restart: true });

  const step = codeStep(pending);
  if (step.resendIn > 0) {
    return res.status(429).json({ error: `Please wait ${step.resendIn} seconds before asking for a new code.`, resendIn: step.resendIn });
  }
  if (pending.codesSent >= MAX_CODES_SENT) {
    delete req.session.pendingLogin;
    return res.status(429).json({ error: "Too many codes were sent. " + LOG_IN_AGAIN, restart: true });
  }
  const user = await User.findById(pending.userId);
  if (!user) {
    delete req.session.pendingLogin;
    return res.status(401).json({ error: LOG_IN_AGAIN, restart: true });
  }
  const code = createCode();
  if (!(await deliverCode(user, code))) return res.status(502).json({ error: CODE_NOT_SENT });
  pending.codeHash = fingerprint(code);
  pending.expiresAt = Date.now() + CODE_MINUTES * 60 * 1000;
  pending.wrongCodes = 0;
  pending.codesSent += 1;
  pending.sentAt = Date.now();
  res.json({ message: "We sent you a new code.", ...codeStep(pending) });
}

const RESET_DONE_MESSAGE = "If an account uses this email, we sent it a code.";

export async function forgotPassword(req, res) {
  const email = readEmail(req.body || {});
  if (!email) {
    return res.status(400).json({
      error: "Please correct the highlighted fields.",
      fields: { email: "Enter an email address in the format name@example.com." },
    });
  }
  await newSession(req);
  const user = await User.findByEmail(email);
  const code = createCode();
  const usable = user && user.status === "active";
  if (usable && !(await deliverCode(user, code, "reset"))) return res.status(502).json({ error: CODE_NOT_SENT });

  req.session.passwordReset = {
    userId: usable ? user.user_id : null,
    email: maskEmail(email),
    sentByEmail: emailIsSetUp && canGetEmail(email),
    codeHash: usable ? fingerprint(code) : fingerprint("no-account-" + createCode() + Date.now()),
    expiresAt: Date.now() + CODE_MINUTES * 60 * 1000,
    wrongCodes: 0,
    codesSent: 1,
    sentAt: Date.now(),
  };
  await saveSession(req);
  res.json({ message: RESET_DONE_MESSAGE, ...codeStep(req.session.passwordReset) });
}

export async function resendResetCode(req, res) {
  const pending = req.session.passwordReset;
  if (!pending) return res.status(401).json({ error: "Enter your email again to get a new code.", restart: true });
  const step = codeStep(pending);
  if (step.resendIn > 0) {
    return res.status(429).json({ error: `Please wait ${step.resendIn} seconds before asking for a new code.`, resendIn: step.resendIn });
  }
  if (pending.codesSent >= MAX_CODES_SENT) {
    delete req.session.passwordReset;
    return res.status(429).json({ error: "Too many codes were sent. Enter your email again later.", restart: true });
  }
  const user = pending.userId ? await User.findById(pending.userId) : null;
  const code = createCode();
  if (user) {
    if (!(await deliverCode(user, code, "reset"))) return res.status(502).json({ error: CODE_NOT_SENT });
    pending.codeHash = fingerprint(code);
  }
  pending.expiresAt = Date.now() + CODE_MINUTES * 60 * 1000;
  pending.wrongCodes = 0;
  pending.codesSent += 1;
  pending.sentAt = Date.now();
  res.json({ message: "We sent you a new code.", ...codeStep(pending) });
}

export function getPendingReset(req, res) {
  const pending = req.session.passwordReset;
  res.json({ pending: pending ? codeStep(pending) : null });
}

export async function resetPassword(req, res) {
  const pending = req.session.passwordReset;
  if (!pending) return res.status(401).json({ error: "Enter your email again to get a new code.", restart: true });

  const body = req.body || {};
  const code = readLoginCode(body);
  const password = readPasswordField(body);
  const fields = {};
  if (!code) fields.code = "Enter the 6-digit code from the email.";
  const passwordProblem = checkNewPassword(password);
  if (passwordProblem) fields.password = passwordProblem;
  if (Object.keys(fields).length > 0) return res.status(400).json({ error: "Please correct the highlighted fields.", fields });

  if (Date.now() > pending.expiresAt) {
    return res.status(401).json({ error: "Please correct the code.", fields: { code: 'This code has expired. Choose "Send a new code".' } });
  }
  if (!sameFingerprint(fingerprint(code), pending.codeHash)) {
    pending.wrongCodes += 1;
    if (pending.wrongCodes >= MAX_WRONG_CODES) {
      delete req.session.passwordReset;
      return res.status(401).json({ error: "Too many wrong codes. Enter your email again to get a new code.", restart: true });
    }
    const left = MAX_WRONG_CODES - pending.wrongCodes;
    return res.status(401).json({
      error: "Please correct the code.",
      fields: { code: `That code isn't right. You have ${left} more ${left === 1 ? "try" : "tries"}.` },
    });
  }

  const user = await User.findById(pending.userId);
  if (!user || user.status !== "active") {
    delete req.session.passwordReset;
    return res.status(401).json({ error: "Enter your email again to get a new code.", restart: true });
  }

  await User.updatePassword(user.user_id, await bcrypt.hash(password, BCRYPT_ROUNDS));
  await newSession(req);
  req.session.userId = user.user_id;
  if (user.role === "admin") req.session.cookie.maxAge = ADMIN_SESSION_MS;
  await saveSession(req);
  await User.endSessions(user.user_id, req.sessionID);
  await User.recordLogin(user.user_id);
  await audit({ user, ip: req.ip }, user.role === "admin" ? "auth.admin_password_set" : "auth.password_reset", "user", user.user_id);

  res.json({ message: "Your new password is saved, and you are logged in.", user: publicUser(await User.findById(user.user_id)) });
}

export function logout(req, res, next) {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie(SESSION_COOKIE);
    res.json({ message: "You are logged out." });
  });
}

export async function getMe(req, res) {
  if (!req.session.userId) return res.json({ user: null });
  const user = await User.findById(req.session.userId);
  res.json({ user: user && user.status === "active" ? publicUser(user) : null });
}

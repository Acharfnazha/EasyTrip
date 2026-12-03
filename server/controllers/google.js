import crypto from "crypto";
import * as User from "../models/user.js";
import { EMAIL_FORMAT } from "../validators/common.js";
import { googleIsSetUp, googleLoginUrl, readGoogleProfile } from "../utils/google.js";
import { startCodeStep } from "./auth.js";

function backToLogin(res, reason) {
  res.redirect("/login.html?google=" + reason);
}

function namesFrom(profile, email) {
  const text = (value) => (typeof value === "string" ? value.trim().slice(0, 50) : "");
  return {
    firstName: text(profile.given_name) || text(profile.name) || email.split("@")[0].slice(0, 50),
    lastName: text(profile.family_name),
  };
}

export function start(req, res, next) {
  if (!googleIsSetUp) {
    return backToLogin(res, "not-set-up");
  }
  const state = crypto.randomBytes(16).toString("hex");
  req.session.googleState = state;
  req.session.save((error) => {
    if (error) return next(error);
    res.redirect(googleLoginUrl(state));
  });
}

export async function callback(req, res) {
  const expectedState = req.session.googleState;
  delete req.session.googleState;

  if (!googleIsSetUp) {
    return backToLogin(res, "not-set-up");
  }
  if (req.query.error) {
    return backToLogin(res, "cancelled");
  }
  if (!expectedState || req.query.state !== expectedState || typeof req.query.code !== "string") {
    console.error(
      expectedState
        ? "Google sign-in stopped: the answer did not match the login this browser started."
        : "Google sign-in stopped: this browser has no login waiting. Open the site with the same address as the redirect URI."
    );
    return backToLogin(res, "failed");
  }

  let profile;
  try {
    profile = await readGoogleProfile(req.query.code);
  } catch (error) {
    console.error(`Google sign-in failed (${error.code || error.message}).`);
    profile = null;
  }
  if (!profile || typeof profile.email !== "string") {
    return backToLogin(res, "failed");
  }

  const email = profile.email.trim().toLowerCase();
  if (profile.email_verified !== true || email.length > 190 || !EMAIL_FORMAT.test(email)) {
    return backToLogin(res, "unverified");
  }

  let user = await User.findByEmail(email);
  if (!user) {
    const names = namesFrom(profile, email);
    try {
      await User.createFromGoogle(names.firstName, names.lastName, email);
    } catch (error) {
      if (error.code !== "ER_DUP_ENTRY") throw error;
    }
    user = await User.findByEmail(email);
  } else {
    await User.markEmailVerified(user.user_id);
  }
  if (user.status !== "active") {
    return backToLogin(res, "suspended");
  }

  const step = await startCodeStep(req, user);
  if (!step) {
    return backToLogin(res, "code-not-sent");
  }
  res.redirect("/login.html?step=code");
}

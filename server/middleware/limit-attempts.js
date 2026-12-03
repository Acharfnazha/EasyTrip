import { rateLimit, ipKeyGenerator } from "express-rate-limit";

export const limitAttempts = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts. Please try again in a few minutes." },
});

export const limitCodeSends = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipFailedRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many codes were requested. Please wait a few minutes and try again." },
});

export const limitMoneyActions = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  keyGenerator: (req) => (req.user ? "money-" + req.user.user_id : "money-ip-" + ipKeyGenerator(req.ip)),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests in a short time. Please wait a few minutes." },
});

export const limitSearch = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many searches. Please slow down." },
});

export const limitMessages = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  skipFailedRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "You sent several messages in a short time. Please wait a few minutes before sending another one." },
});

export const limitDocumentScans = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  keyGenerator: (req) => "user-" + req.user.user_id,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "You scanned many photos in a short time. Please wait a few minutes and try again." },
});

export const limitSelfies = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  keyGenerator: (req) => "selfie-user-" + req.user.user_id,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "You sent many photos in a short time. Please wait a few minutes and try again." },
});

function codeGuessLimiter(sessionKey) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => {
      const pending = req.session && req.session[sessionKey];
      return pending && pending.userId ? `${sessionKey}-user-${pending.userId}` : `${sessionKey}-ip-${ipKeyGenerator(req.ip)}`;
    },
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many wrong codes for this account. Please wait 15 minutes, then ask for a new code.", restart: true },
  });
}

export const limitLoginCodeGuesses = codeGuessLimiter("pendingLogin");
export const limitResetCodeGuesses = codeGuessLimiter("passwordReset");

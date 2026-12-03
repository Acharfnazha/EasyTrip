import * as User from "../models/user.js";

export async function isAuth(req, res, next) {
  if (!req.session.userId) {
    return res.status(401).json({ error: "Please log in first." });
  }

  const user = await User.findById(req.session.userId);
  if (!user || user.status !== "active") {
    return req.session.destroy(() => {
      res.status(user ? 403 : 401).json({
        error: user ? "This account is suspended. Please contact EasyTrip support." : "Please log in first.",
        code: user ? "suspended" : undefined,
      });
    });
  }

  req.user = user;
  next();
}

export async function loadUser(req, res, next) {
  const user = req.session.userId ? await User.findById(req.session.userId) : null;
  req.user = user && user.status === "active" ? user : null;
  next();
}

export function isAdmin(req, res, next) {
  if (req.user.role !== "admin") {
    return res.status(403).json({ error: "Only admins can do this." });
  }
  next();
}

export function isProviderAccount(req, res, next) {
  if (req.user.role !== "provider") {
    return res.status(403).json({ error: "This is for service provider accounts.", code: "not-provider" });
  }
  next();
}

export function isApprovedProvider(req, res, next) {
  if (req.user.role !== "provider") {
    return res.status(403).json({ error: "This is for service provider accounts.", code: "not-provider" });
  }
  if (req.user.provider_status !== "approved") {
    return res.status(403).json({
      error: "Your business account isn't approved yet. You can use these tools once the EasyTrip team approves your application.",
      code: "provider-not-approved",
    });
  }
  if (!req.user.id_verified) {
    return res.status(403).json({ error: "Your identity verification must be valid to use the business tools.", code: "not-verified" });
  }
  next();
}

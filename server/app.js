// The EasyTrip website and API. server/server.js starts it on your computer; on Vercel,
// api/index.js hands every request that isn't a file in public/ to it.
import path from "path";
import express from "express";
import session from "express-session";
import MySQLStoreFactory from "express-mysql-session";

import config from "./config.js";
import rootDir from "./utils/path.js";
import db from "./utils/database.js";
import authRoutes from "./routes/auth.js";
import adminRoutes from "./routes/admin.js";
import stayRoutes from "./routes/stays.js";
import destinationRoutes from "./routes/destinations.js";
import idDocumentRoutes from "./routes/id-document.js";
import inquiryRoutes from "./routes/inquiries.js";
import { bookingRoutes, ticketRoutes, creditRoutes, invoiceRoutes, searchRoutes } from "./routes/bookings.js";
import providerRoutes from "./routes/provider.js";
import pageRoutes from "./routes/pages.js";
import systemRoutes from "./routes/system.js";
import { viewsDir } from "./controllers/pages.js";
import { runJobsOnRequests } from "./utils/scheduler.js";
import { sendUploadedImage } from "./utils/file.js";
import { securityHeaders } from "./middleware/security-headers.js";
import * as errorController from "./controllers/error.js";

if (!config.sessionSecret) {
  throw new Error("SESSION_SECRET is missing. Set it in .env (or in Vercel: Settings → Environment Variables).");
}

const app = express();
app.disable("x-powered-by");

// Behind Vercel's proxy, this makes Express see the visitor's IP (for the rate limits) and
// HTTPS (for the secure session cookie).
const trustProxy = process.env.TRUST_PROXY || (config.onVercel ? "1" : "");
if (trustProxy) app.set("trust proxy", Number(trustProxy) || 1);

const MySQLStore = MySQLStoreFactory(session);
export const sessionStore = new MySQLStore({}, db);

app.use(securityHeaders);
if (config.onVercel) app.use(runJobsOnRequests);

app.set("view engine", "ejs");
app.set("views", viewsDir);
app.use(pageRoutes);
app.use(express.static(path.join(rootDir, "public")));
app.get("/assets/images/uploads/:name", sendUploadedImage);

app.use(express.json({ limit: "100kb" }));

app.use(
  session({
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    store: sessionStore,
    cookie: {
      maxAge: 1000 * 60 * 60 * 2,
      httpOnly: true,
      sameSite: "lax",
      secure: config.isProduction,
    },
  })
);

app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
app.use("/api", systemRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/stays", stayRoutes);
app.use("/api/destinations", destinationRoutes);
app.use("/api/id-document", idDocumentRoutes);
app.use("/api/inquiries", inquiryRoutes);
app.use("/api/bookings", bookingRoutes);
app.use("/api/tickets", ticketRoutes);
app.use("/api/credit", creditRoutes);
app.use("/api/invoices", invoiceRoutes);
app.use("/api/search", searchRoutes);
app.use("/api/provider", providerRoutes);

app.use("/api", errorController.apiNotFound);
app.use(errorController.pageNotFound);
app.use(errorController.handleError);

export default app;

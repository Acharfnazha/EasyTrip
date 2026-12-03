import fs from "fs";
import path from "path";
import express from "express";
import session from "express-session";
import MySQLStoreFactory from "express-mysql-session";

import config from "./config.js";
import rootDir from "./utils/path.js";
import db, { explainDatabaseError } from "./utils/database.js";
import authRoutes from "./routes/auth.js";
import adminRoutes from "./routes/admin.js";
import stayRoutes from "./routes/stays.js";
import destinationRoutes from "./routes/destinations.js";
import idDocumentRoutes from "./routes/id-document.js";
import inquiryRoutes from "./routes/inquiries.js";
import { bookingRoutes, ticketRoutes, creditRoutes, invoiceRoutes, searchRoutes } from "./routes/bookings.js";
import providerRoutes from "./routes/provider.js";
import pageRoutes from "./routes/pages.js";
import { viewsDir } from "./controllers/pages.js";
import { startScheduler } from "./utils/scheduler.js";
import { securityHeaders } from "./middleware/security-headers.js";
import * as errorController from "./controllers/error.js";

if (!config.sessionSecret) {
  console.error("SESSION_SECRET is missing. Copy .env.example to .env and fill it in.");
  process.exit(1);
}

const app = express();
app.disable("x-powered-by");
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || 1);

const MySQLStore = MySQLStoreFactory(session);
const sessionStore = new MySQLStore({}, db);

app.use(securityHeaders);

app.set("view engine", "ejs");
app.set("views", viewsDir);
app.use(pageRoutes);
app.use(express.static(path.join(rootDir, "public")));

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

async function pendingMigrations() {
  const files = fs.readdirSync(path.join(rootDir, "server", "migrations"))
    .filter((name) => /^\d{3}-.+\.js$/.test(name))
    .map((name) => name.replace(/\.js$/, ""));
  let applied = [];
  try {
    [applied] = await db.query("SELECT name FROM schema_migrations");
  } catch (error) {
    if (error.code !== "ER_NO_SUCH_TABLE") throw error;
  }
  const done = new Set(applied.map((row) => row.name));
  return files.filter((name) => !done.has(name));
}

async function start() {
  try {
    await db.query("SELECT 1 FROM users LIMIT 1");
    const pending = await pendingMigrations();
    if (pending.length) {
      console.error(`The database needs ${pending.length} upgrade(s): ${pending.join(", ")}. Run: npm run migrate`);
      process.exit(1);
    }
    await sessionStore.onReady();
  } catch (error) {
    console.error(`Could not connect to the database. ${explainDatabaseError(error)}`);
    process.exit(1);
  }

  app.listen(config.port, (error) => {
    if (error?.code === "EADDRINUSE") {
      console.error(`Port ${config.port} is already in use: EasyTrip (or another app) is already running. Stop it first, or set PORT in .env to another number.`);
      process.exit(1);
    }
    if (error) {
      console.error(`Could not start on port ${config.port}: ${error.message}`);
      process.exit(1);
    }
    console.log(`EasyTrip is running at http://localhost:${config.port}`);
    startScheduler();
  });
}

start();

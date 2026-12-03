import fs from "fs";
import path from "path";

import config from "./config.js";
import rootDir from "./utils/path.js";
import db, { explainDatabaseError } from "./utils/database.js";
import { startScheduler } from "./utils/scheduler.js";

if (!config.sessionSecret) {
  console.error("SESSION_SECRET is missing. Copy .env.example to .env and fill it in.");
  process.exit(1);
}

const { default: app, sessionStore } = await import("./app.js");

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

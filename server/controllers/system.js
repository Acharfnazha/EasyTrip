import crypto from "crypto";
import config from "../config.js";
import db from "../utils/database.js";
import { runDailyJobs } from "../utils/scheduler.js";
import { paddleAvailable } from "../utils/ocr/paddle.js";
import { faceModelsAvailable } from "../utils/face/face.js";

// A quick check that the site, its database and the identity models are there.
// It shows no settings or secrets.
export async function health(req, res) {
  const models = paddleAvailable() && faceModelsAvailable() ? "installed" : "missing";
  try {
    await db.query("SELECT 1");
    res.json({ ok: true, database: "up", models });
  } catch {
    res.status(503).json({ ok: false, database: "down", models });
  }
}

function sameSecret(given, expected) {
  const a = Buffer.from(String(given));
  const b = Buffer.from(String(expected));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Called once a day by Vercel Cron, which sends "Authorization: Bearer <CRON_SECRET>".
export async function dailyJobs(req, res) {
  if (!config.cronSecret) return res.status(404).json({ error: "Not found." });
  if (!sameSecret(req.get("authorization") || "", "Bearer " + config.cronSecret)) {
    return res.status(401).json({ error: "Not allowed." });
  }
  res.json({ ok: true, ...(await runDailyJobs()) });
}

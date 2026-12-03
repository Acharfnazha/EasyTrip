// Runs on Vercel before each deployment (vercel.json → buildCommand).
// 1. Downloads the OCR and face models (ml-models/ is not in Git) and checks their checksums.
// 2. On production deployments, applies the database upgrades in server/migrations.
// If a step fails, the build stops and the previous deployment stays online.
import { spawnSync } from "child_process";
import path from "path";
import rootDir from "../utils/path.js";

function step(title, script) {
  console.log(`\n== ${title}`);
  const result = spawnSync(process.execPath, [path.join(rootDir, "server", "scripts", script)], { stdio: "inherit" });
  return result.status === 0;
}

let ok = true;
for (let attempt = 1; attempt <= 3; attempt++) {
  ok = step(`Identity verification models (attempt ${attempt})`, "download-models.js");
  if (ok) break;
}
if (!ok) {
  if ((process.env.ALLOW_MISSING_MODELS || "").toLowerCase() === "true") {
    console.warn("The models are missing: the site will read documents with Tesseract.js and skip the face check.");
  } else {
    console.error("The models could not be downloaded. Redeploy to try again, or set ALLOW_MISSING_MODELS=true.");
    process.exit(1);
  }
}

const production = process.env.VERCEL_ENV === "production";
const hasDatabase = Boolean(process.env.DB_HOST) && !/^(localhost|127\.0\.0\.1)$/.test(process.env.DB_HOST);
if (production && hasDatabase) {
  if (!step("Database upgrades", "migrate.js")) {
    console.error("The database upgrade failed. Check DB_HOST, DB_USER, DB_PASSWORD and DB_NAME in Vercel.");
    process.exit(1);
  }
} else if (production) {
  console.warn("\nDB_HOST is not set in Vercel yet: the database upgrades were skipped.");
}
console.log("\nBuild finished.");

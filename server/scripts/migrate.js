import fs from "fs";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import mysql from "mysql2/promise";
import config from "../config.js";
import { createHelpers } from "../migrations/helpers.js";

const folder = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "migrations");

export async function runMigrations({ log = console.log, listOnly = false } = {}) {
  const connection = await mysql.createConnection({ ...config.db, charset: "utf8mb4" });
  try {
    await connection.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name        VARCHAR(100) NOT NULL,
      description VARCHAR(255) NULL,
      applied_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

    const [doneRows] = await connection.query("SELECT name, applied_at FROM schema_migrations");
    const done = new Map(doneRows.map((row) => [row.name, row.applied_at]));
    const files = fs.readdirSync(folder).filter((name) => /^\d{3}-.+\.js$/.test(name)).sort();
    const applied = [];

    for (const file of files) {
      const name = file.replace(/\.js$/, "");
      if (listOnly) {
        log(`${done.has(name) ? "applied" : "PENDING"}  ${name}`);
        continue;
      }
      if (done.has(name)) continue;
      const migration = await import(pathToFileURL(path.join(folder, file)).href);
      log(`Applying ${name}: ${migration.description || ""}`);
      await migration.up(createHelpers(connection));
      await connection.query("INSERT INTO schema_migrations (name, description) VALUES (?, ?)", [name, migration.description || null]);
      applied.push(name);
    }
    if (!listOnly) log(applied.length ? `Done: ${applied.length} migration(s) applied.` : "The database is up to date.");
    return applied;
  } finally {
    await connection.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runMigrations({ listOnly: process.argv.includes("--list") }).catch((error) => {
    console.error("Migration failed:", error.message);
    process.exit(1);
  });
}

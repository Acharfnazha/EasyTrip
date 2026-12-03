import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import mysql from "mysql2/promise";
import dotenv from "dotenv";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
dotenv.config({ path: path.join(root, ".env"), quiet: true });
export const TEST_DB = process.env.TEST_DB_NAME || "easytrip_test";
if (TEST_DB === (process.env.DB_NAME || "easytrip_db")) throw new Error("The test database must not be the real database.");

function sqlFile(name) {
  return fs.readFileSync(path.join(root, "database", name), "utf8")
    .replace(/^\s*CREATE DATABASE[\s\S]*?;\s*$/m, "")
    .replace(/^\s*USE\s+\w+\s*;\s*$/gm, "");
}

export async function setupTestDatabase() {
  const base = { host: process.env.DB_HOST || "localhost", port: Number(process.env.DB_PORT) || 3306, user: process.env.DB_USER || "root", password: process.env.DB_PASSWORD || "" };
  const admin = await mysql.createConnection({ ...base, multipleStatements: true });
  await admin.query(`DROP DATABASE IF EXISTS \`${TEST_DB}\``);
  await admin.query(`CREATE DATABASE \`${TEST_DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await admin.query(`USE \`${TEST_DB}\``);
  await admin.query(sqlFile("schema.sql"));
  await admin.query(sqlFile("seed.sql"));
  await admin.end();

  process.env.DB_NAME = TEST_DB;
  const { runMigrations } = await import("../server/scripts/migrate.js");
  await runMigrations({ log: () => {} });
  return TEST_DB;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  setupTestDatabase().then((name) => console.log(`Test database ${name} is ready.`)).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

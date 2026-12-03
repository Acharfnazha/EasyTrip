// npm run copy-to-cloud            (add -- --replace to overwrite a cloud database that has data)
// Copies your local EasyTrip database to the cloud database written in .env.cloud:
// every table exactly as it is (columns, keys, foreign keys, checks), every row (except the
// login sessions), then the upgrades in server/migrations, then the uploaded photos
// (public/assets/images/uploads, private/documents, private/selfies) into stored_files.
// Your local database and files are only read, never changed.
import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";
import dotenv from "dotenv";
import mysql from "mysql2/promise";
import rootDir from "../utils/path.js";
import { insertStoredFile } from "../utils/storage.js";

const replace = process.argv.includes("--replace");
const read = (file) => (fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : null);
const local = read(path.join(rootDir, ".env"));
const cloud = read(path.resolve(rootDir, process.env.CLOUD_ENV_FILE || ".env.cloud"));

function fail(message) {
  console.error(message);
  process.exit(1);
}
if (!local) fail("There is no .env file.");
if (!cloud) fail("There is no .env.cloud file. Run: npm run cloud-env, then fill in the DB_ values from TiDB Cloud.");
if (!cloud.DB_HOST || !cloud.DB_USER) {
  fail("Fill in DB_HOST, DB_USER and DB_PASSWORD in .env.cloud (TiDB Cloud → your cluster → Connect).");
}

const sourceName = local.DB_NAME || "easytrip_db";
const targetName = cloud.DB_NAME || "easytrip_db";
const sameServer = (cloud.DB_HOST === (local.DB_HOST || "localhost")) && (Number(cloud.DB_PORT) || 4000) === (Number(local.DB_PORT) || 3306);
if (sameServer && targetName === sourceName) fail(".env.cloud points to your local database itself. Nothing was changed.");
const tls = (cloud.DB_SSL || "true").toLowerCase() !== "false"
  ? { minVersion: "TLSv1.2", rejectUnauthorized: true, ...(cloud.DB_SSL_CA ? { ca: cloud.DB_SSL_CA.replace(/\\n/g, "\n") } : {}) }
  : undefined;

// Dates: DATE values are copied as text (no time zone). DATETIME values are read in this
// computer's time zone and written in UTC, the time zone of the cloud database and of Vercel.
const source = await mysql.createConnection({
  host: local.DB_HOST || "localhost", port: Number(local.DB_PORT) || 3306, user: local.DB_USER || "root",
  password: local.DB_PASSWORD || "", database: sourceName, charset: "utf8mb4",
  dateStrings: ["DATE"], jsonStrings: true, timezone: "local",
});
const target = await mysql.createConnection({
  host: cloud.DB_HOST, port: Number(cloud.DB_PORT) || 4000, user: cloud.DB_USER, password: cloud.DB_PASSWORD,
  ssl: tls, charset: "utf8mb4", timezone: "Z", multipleStatements: false,
}).catch((error) => fail(`Could not connect to the cloud database: ${error.message}`));

const [[{ version }]] = await target.query("SELECT VERSION() AS version");
const tidb = /tidb/i.test(version);
console.log(`Connected to the cloud database (${tidb ? "TiDB" : "MySQL"} ${version}).`);

await target.query(`CREATE DATABASE IF NOT EXISTS \`${targetName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
await target.query(`USE \`${targetName}\``);

const [targetTables] = await target.query("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()");
if (targetTables.length) {
  const hasUsers = targetTables.some((table) => table.name === "users")
    && (await target.query("SELECT COUNT(*) AS total FROM users"))[0][0].total > 0;
  if (hasUsers && !replace) {
    fail(`The cloud database "${targetName}" already has users. Nothing was changed.\nTo overwrite it with your local data, run: npm run copy-to-cloud -- --replace`);
  }
  await target.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const table of targetTables) await target.query(`DROP TABLE \`${table.name}\``);
  console.log(`Emptied the cloud database (${targetTables.length} tables).`);
}

if (tidb) {
  // TiDB ignores CHECK constraints unless this is on. It must be on before the tables are made.
  try {
    await target.query("SET GLOBAL tidb_enable_check_constraint = ON");
    await target.query("SET SESSION tidb_enable_check_constraint = ON");
    console.log("CHECK constraints: enforced.");
  } catch (error) {
    console.warn(`CHECK constraints could not be turned on (${error.message}). The site still checks every value itself.`);
  }
}
await target.query("SET FOREIGN_KEY_CHECKS = 0");

// Tables in an order where a table comes after the tables it points to.
const [tableRows] = await source.query(
  "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME",
  [sourceName]
);
const [links] = await source.query(
  `SELECT TABLE_NAME AS child, REFERENCED_TABLE_NAME AS parent FROM information_schema.KEY_COLUMN_USAGE
   WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL`,
  [sourceName]
);
const ordered = [];
const pending = new Set(tableRows.map((row) => row.name));
while (pending.size) {
  const ready = [...pending].filter((name) => links.every((link) => link.child !== name || link.parent === name || !pending.has(link.parent)));
  const next = ready.length ? ready : [...pending];
  next.forEach((name) => { ordered.push(name); pending.delete(name); });
}

const SKIP_ROWS = new Set(["sessions"]);
const counts = [];
for (const table of ordered) {
  const [[created]] = await source.query(`SHOW CREATE TABLE \`${table}\``);
  await target.query(created["Create Table"]);

  let copied = 0;
  if (!SKIP_ROWS.has(table)) {
    const [keyRows] = await source.query(
      `SELECT COLUMN_NAME AS name FROM information_schema.KEY_COLUMN_USAGE
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND CONSTRAINT_NAME = 'PRIMARY' ORDER BY ORDINAL_POSITION`,
      [sourceName, table]
    );
    const orderBy = keyRows.length ? "ORDER BY " + keyRows.map((row) => `\`${row.name}\``).join(", ") : "";
    for (let offset = 0; ; offset += 200) {
      const [rows, fields] = await source.query(`SELECT * FROM \`${table}\` ${orderBy} LIMIT 200 OFFSET ${offset}`);
      if (!rows.length) break;
      const columns = fields.map((field) => field.name);
      await target.query(
        `INSERT INTO \`${table}\` (${columns.map((name) => `\`${name}\``).join(", ")}) VALUES ?`,
        [rows.map((row) => columns.map((name) => row[name]))]
      );
      copied += rows.length;
    }
  }
  counts.push({ table, rows: copied, note: SKIP_ROWS.has(table) ? "login sessions are not copied" : "" });
}
await target.query("SET FOREIGN_KEY_CHECKS = 1");
console.log(`Copied ${ordered.length} tables.`);

// Check: every table has as many rows online as on this computer.
let problems = 0;
for (const entry of counts) {
  if (SKIP_ROWS.has(entry.table)) continue;
  const [[{ total }]] = await target.query(`SELECT COUNT(*) AS total FROM \`${entry.table}\``);
  entry.online = Number(total);
  if (entry.online !== entry.rows) problems++;
}

// The upgrades that are not in your local database yet (for example stored_files).
const migrate = spawnSync(process.execPath, [path.join(rootDir, "server", "scripts", "migrate.js")], {
  stdio: "inherit",
  env: { ...process.env, ...cloud, DB_PORT: cloud.DB_PORT || "4000", DB_NAME: targetName, DB_SSL: tls ? "true" : "false" },
});
if (migrate.status !== 0) fail("The database upgrades failed on the cloud database.");

// The uploaded photos.
const FOLDERS = [
  ["uploads", path.join(rootDir, "public", "assets", "images", "uploads")],
  ["documents", path.join(rootDir, "private", "documents")],
  ["selfies", path.join(rootDir, "private", "selfies")],
];
let files = 0;
for (const [area, folder] of FOLDERS) {
  const names = fs.existsSync(folder) ? fs.readdirSync(folder).filter((name) => fs.statSync(path.join(folder, name)).isFile()) : [];
  for (const name of names) {
    const [[exists]] = await target.query("SELECT COUNT(*) AS total FROM stored_files WHERE area = ? AND name = ?", [area, name]);
    if (exists.total) continue;
    await target.beginTransaction();
    await insertStoredFile(target, area, name, fs.readFileSync(path.join(folder, name)));
    await target.commit();
    files++;
  }
}
console.log(`Copied ${files} uploaded photo(s) into stored_files.`);

console.table(counts);
await source.end();
await target.end();
if (problems) fail(`${problems} table(s) don't have the same number of rows online.`);
console.log("Done: the cloud database matches your local database.");
process.exit(0);

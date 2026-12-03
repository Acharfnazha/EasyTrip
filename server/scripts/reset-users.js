import fs from "fs";
import path from "path";
import mysql from "mysql2/promise";
import config from "../config.js";
import rootDir from "../utils/path.js";

const TABLES = [
  "sessions", "email_outbox", "reviews", "invoices", "provider_transactions", "withdrawal_requests",
  "provider_wallets", "credit_transactions", "bookings", "tickets", "inquiry_replies", "inquiries",
  "id_documents", "provider_profiles", "audit_logs",
];

async function main() {
  const really = process.argv.includes("--yes");
  const connection = await mysql.createConnection({ ...config.db, charset: "utf8mb4" });
  try {
    const [admins] = await connection.query("SELECT user_id, email FROM users WHERE role = 'admin' AND status = 'active'");
    if (admins.length === 0) throw new Error("There is no active administrator: nothing is deleted (grant one first).");
    const [[{ others }]] = await connection.query("SELECT COUNT(*) AS others FROM users WHERE NOT (role = 'admin' AND status = 'active')");
    console.log(`Kept administrators: ${admins.map((a) => a.email).join(", ")}`);
    console.log(`Accounts to delete: ${others}`);
    for (const table of TABLES) {
      const [[{ n }]] = await connection.query(`SELECT COUNT(*) AS n FROM \`${table}\``);
      console.log(`  ${table}: ${n} row(s) to delete`);
    }
    if (!really) {
      console.log("\nNothing was changed. Run again with --yes to do it.");
      return;
    }

    const [providerImages] = await connection.query("SELECT image FROM accommodations WHERE provider_id IS NOT NULL");
    await connection.beginTransaction();
    for (const table of TABLES) await connection.query(`DELETE FROM \`${table}\``);
    await connection.query("DELETE FROM discounts WHERE user_id IS NOT NULL");
    await connection.query("DELETE FROM accommodations WHERE provider_id IS NOT NULL");
    await connection.query("DELETE FROM users WHERE NOT (role = 'admin' AND status = 'active')");
    await connection.query("UPDATE users SET credit = 0, failed_logins = 0, locked_until = NULL");
    await connection.commit();

    for (const table of [...TABLES.filter((t) => t !== "sessions" && t !== "provider_wallets" && t !== "provider_profiles")]) {
      await connection.query(`ALTER TABLE \`${table}\` AUTO_INCREMENT = 1`);
    }
    await connection.query(
      "INSERT INTO audit_logs (actor_role, action, target_type, details) VALUES ('cli', 'system.reset_users', 'system', ?)",
      [JSON.stringify({ keptAdmins: admins.map((a) => a.email), deletedAccounts: others })]
    );

    let files = 0;
    for (const folder of ["documents", "selfies"]) {
      const dir = path.join(rootDir, "private", folder);
      for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
        fs.rmSync(path.join(dir, name), { force: true });
        files++;
      }
    }
    for (const { image } of providerImages) {
      if (image && image.startsWith("assets/images/uploads/")) {
        fs.rmSync(path.join(rootDir, "public", image), { force: true });
        files++;
      }
    }
    console.log(`\nDone: ${others} account(s) and their data deleted, everyone logged out, ${files} private file(s) removed.`);
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    await connection.end();
  }
}

main().catch((error) => {
  console.error("Reset failed:", error.message);
  process.exit(1);
});

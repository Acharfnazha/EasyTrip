import mysql from "mysql2/promise";
import config from "../config.js";
import { EMAIL_FORMAT } from "../validators/common.js";

function usage() {
  console.log("Usage: npm run admin -- list | grant <email> | revoke <email>");
  process.exit(1);
}

async function audit(connection, action, userId, email) {
  await connection.query(
    "INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (NULL, 'cli', ?, 'user', ?, ?)",
    [action, String(userId), JSON.stringify({ email, via: "server command line" })]
  ).catch(() => {});
}

async function endSessions(connection, userId) {
  await connection.query("DELETE FROM sessions WHERE JSON_VALID(data) AND JSON_EXTRACT(data, '$.userId') = ?", [userId]);
}

async function main() {
  const [command, rawEmail] = process.argv.slice(2);
  if (!command) usage();
  const connection = await mysql.createConnection({ ...config.db, charset: "utf8mb4" });
  try {
    if (command === "list") {
      const [rows] = await connection.query(
        "SELECT user_id, email, status, (password_hash IS NOT NULL) AS has_password FROM users WHERE role = 'admin' ORDER BY user_id"
      );
      if (rows.length === 0) console.log("There is no administrator. Run: npm run admin -- grant <email>");
      for (const row of rows) {
        console.log(`#${row.user_id}  ${row.email}  ${row.status}  ${row.has_password ? "password set" : "NO PASSWORD YET (use Forgot password)"}`);
      }
      return;
    }

    const email = String(rawEmail || "").trim().toLowerCase();
    if (!EMAIL_FORMAT.test(email) || email.length > 190) usage();
    const [[user]] = await connection.query("SELECT user_id, role, status, password_hash IS NOT NULL AS has_password FROM users WHERE email = ?", [email]);

    if (command === "grant") {
      if (user) {
        await connection.query("UPDATE users SET role = 'admin', status = 'active', status_reason = NULL WHERE user_id = ?", [user.user_id]);
        await endSessions(connection, user.user_id);
        await audit(connection, "admin.grant", user.user_id, email);
        console.log(`${email} (#${user.user_id}) is now an administrator. Its existing data was kept.`);
        console.log(user.has_password
          ? "It logs in with its existing password, then the code emailed to it."
          : "It has no password yet: open the login page, choose \"Forgot password\" and follow the emailed code.");
      } else {
        const [result] = await connection.query(
          "INSERT INTO users (first_name, last_name, email, password_hash, role) VALUES ('EasyTrip', 'Administrator', ?, NULL, 'admin')",
          [email]
        );
        await audit(connection, "admin.grant", result.insertId, email);
        console.log(`An administrator account was created for ${email} (#${result.insertId}), without a password.`);
        console.log("Its owner sets the password with \"Forgot password\" on the login page (a code is emailed first).");
      }
    } else if (command === "revoke") {
      if (!user || user.role !== "admin") {
        console.log(`${email} is not an administrator.`);
        return;
      }
      const [[{ admins }]] = await connection.query("SELECT COUNT(*) AS admins FROM users WHERE role = 'admin' AND status = 'active'");
      if (admins <= 1) {
        console.log("This is the last active administrator: grant another one first.");
        process.exitCode = 1;
        return;
      }
      await connection.query("UPDATE users SET role = 'customer' WHERE user_id = ?", [user.user_id]);
      await endSessions(connection, user.user_id);
      await audit(connection, "admin.revoke", user.user_id, email);
      console.log(`${email} is no longer an administrator, and was logged out everywhere.`);
    } else {
      usage();
    }
  } finally {
    await connection.end();
  }
}

main().catch((error) => {
  console.error("Failed:", error.message);
  process.exit(1);
});

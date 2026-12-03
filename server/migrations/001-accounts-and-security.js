export const description = "Account roles, status, email verification, login lockout; disable the seed admin";

export async function up(h) {
  await h.modifyColumn("users", "role",
    "ENUM('customer','provider','admin') NOT NULL DEFAULT 'customer'",
    "enum('customer','provider','admin')");

  await h.addColumn("users", "status", "ENUM('active','suspended') NOT NULL DEFAULT 'active' AFTER role");
  await h.addColumn("users", "status_reason", "VARCHAR(255) NULL AFTER status");
  await h.addColumn("users", "email_verified_at", "DATETIME NULL AFTER email");
  await h.addColumn("users", "failed_logins", "SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER password_hash");
  await h.addColumn("users", "locked_until", "DATETIME NULL AFTER failed_logins");
  await h.addColumn("users", "password_changed_at", "DATETIME NULL AFTER locked_until");
  await h.addColumn("users", "last_login_at", "DATETIME NULL AFTER password_changed_at");
  await h.addIndex("users", "idx_users_role_status", "KEY idx_users_role_status (role, status)");

  const seedAdmins = await h.query("SELECT user_id FROM users WHERE email = 'admin@example.com'");
  for (const { user_id: id } of seedAdmins) {
    await h.query(
      `UPDATE users SET role = 'customer', status = 'suspended', password_hash = NULL,
         status_reason = 'Default seed administrator disabled for security'
       WHERE user_id = ?`, [id]);
    await h.query("DELETE FROM sessions WHERE JSON_VALID(data) AND JSON_EXTRACT(data, '$.userId') = ?", [id]);
  }
}

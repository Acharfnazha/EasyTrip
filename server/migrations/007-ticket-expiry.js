export const description = "Expiry time on ticket requests";

export async function up(h) {
  await h.addColumn("tickets", "expires_at", "DATETIME NULL AFTER payment_status");
}

export const description = "Subtotal (price before discount) on bookings and tickets";

export async function up(h) {
  await h.addColumn("bookings", "subtotal_price", "DECIMAL(10,2) NULL AFTER travelers");
  await h.addColumn("tickets", "subtotal_price", "DECIMAL(10,2) NULL AFTER seat_class");
  await h.query("UPDATE bookings SET subtotal_price = total_price WHERE subtotal_price IS NULL AND discount_percent IS NULL");
  await h.query("UPDATE tickets SET subtotal_price = total_price WHERE subtotal_price IS NULL AND discount_percent IS NULL AND total_price IS NOT NULL");
}

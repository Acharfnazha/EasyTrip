export const description = "No retroactive feedback emails for reservations that ended before the upgrade";

export async function up(h) {
  await h.query("UPDATE bookings SET feedback_sent_at = NOW() WHERE feedback_sent_at IS NULL AND end_date < CURDATE()");
  await h.query("UPDATE tickets SET feedback_sent_at = NOW() WHERE feedback_sent_at IS NULL AND COALESCE(return_date, depart_date) < CURDATE()");
}

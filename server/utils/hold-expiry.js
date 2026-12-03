import config from "../config.js";

const DAY_MS = 24 * 3600 * 1000;

export function holdExpiry(firstDay, now = Date.now()) {
  const confirmBy = now + config.bookings.confirmHours * 3600 * 1000;
  const dayStart = new Date(firstDay + "T00:00:00").getTime();
  const deadline = dayStart > now ? dayStart : dayStart + DAY_MS;
  return new Date(Math.min(confirmBy, deadline));
}

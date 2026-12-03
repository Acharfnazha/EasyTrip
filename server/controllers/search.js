import db, { escapeLike } from "../utils/database.js";
import { readText } from "../validators/common.js";
import { PUBLIC_CONDITION } from "../models/accommodation.js";

const LIMIT = 6;

export async function search(req, res) {
  const q = readText(req.query.q).replace(/\s+/g, " ");
  if (q.length < 2) return res.json({ query: q, results: [] });
  if (q.length > 80) return res.status(400).json({ error: "The search can be 80 characters at most." });
  const pattern = "%" + escapeLike(q) + "%";
  const starts = escapeLike(q) + "%";

  const [stays] = await db.execute(
    `SELECT a.acc_id, a.name, a.type, a.price, a.image, a.image_alt, d.name AS dest_name, d.country
     FROM accommodations a
     JOIN destinations d ON d.dest_id = a.dest_id
     LEFT JOIN provider_profiles pp ON pp.user_id = a.provider_id
     LEFT JOIN users pu ON pu.user_id = a.provider_id
     WHERE ${PUBLIC_CONDITION} AND (a.name LIKE ? OR d.name LIKE ? OR d.country LIKE ? OR a.type LIKE ?)
     ORDER BY a.name LIKE ? DESC, a.name
     LIMIT ${LIMIT}`,
    [pattern, pattern, pattern, starts, starts]
  );
  const [destinations] = await db.execute(
    `SELECT MIN(dest_id) AS dest_id, name, country, GROUP_CONCAT(DISTINCT season ORDER BY FIELD(season,'winter','spring','summer','autumn')) AS seasons
     FROM destinations WHERE name LIKE ? OR country LIKE ?
     GROUP BY name, country ORDER BY name LIKE ? DESC, name LIMIT ${LIMIT}`,
    [pattern, pattern, starts]
  );

  const results = [];
  for (const d of destinations) {
    const seasons = String(d.seasons || "").split(",").filter(Boolean);
    const place = d.name === d.country ? d.country : `${d.name}, ${d.country}`;
    results.push({
      kind: "destination", title: place, subtitle: `Destination · best in ${seasons.join(", ")}`,
      url: `stays.html?q=${encodeURIComponent(d.name)}`,
    });
  }
  for (const s of stays) {
    results.push({
      kind: s.type, title: s.name,
      subtitle: `${s.type === "chalet" ? "Chalet" : "Hotel"} · ${s.dest_name === s.country ? s.country : `${s.dest_name}, ${s.country}`} · from $${Number(s.price).toLocaleString("en-US")}/night`,
      image: s.image, imageAlt: s.image_alt,
      url: `${s.type === "chalet" ? "chalets" : "hotels"}.html?q=${encodeURIComponent(s.name)}`,
    });
  }
  const place = destinations[0] ? destinations[0].name : null;
  if (place) {
    results.push({ kind: "flight", title: `Flights to ${place}`, subtitle: "Tickets · compare classes and book with your wallet", url: `flight.html?to=${encodeURIComponent(place)}` });
    results.push({ kind: "ground", title: `Bus & train to ${place}`, subtitle: "Tickets · bus and train fares", url: `bus-train.html?to=${encodeURIComponent(place)}` });
  } else if (/flight|plane|fly|air|طير/i.test(q)) {
    results.push({ kind: "flight", title: "Flights", subtitle: "Tickets · plan and book a flight", url: "flight.html" });
  } else if (/bus|train|rail/i.test(q)) {
    results.push({ kind: "ground", title: "Bus & train", subtitle: "Tickets · plan a bus or train trip", url: "bus-train.html" });
  }
  res.json({ query: q, results });
}

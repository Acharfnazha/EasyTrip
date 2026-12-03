import db from "../utils/database.js";

export async function findAll() {
  const [rows] = await db.execute(
    `SELECT dest_id, name, country, season
     FROM destinations
     ORDER BY country, name, FIELD(season, 'winter', 'spring', 'summer', 'autumn')`
  );
  return rows;
}

export async function findById(destId) {
  const [rows] = await db.execute(
    "SELECT dest_id, name, country, season FROM destinations WHERE dest_id = ?",
    [destId]
  );
  return rows[0];
}

export async function findAllWithStays() {
  const [rows] = await db.execute(
    `SELECT d.dest_id, d.name, d.country, d.season, COUNT(a.acc_id) AS stays
     FROM destinations d
     LEFT JOIN accommodations a ON a.dest_id = d.dest_id
     GROUP BY d.dest_id, d.name, d.country, d.season
     ORDER BY d.country, d.name, FIELD(d.season, 'winter', 'spring', 'summer', 'autumn')`
  );
  return rows;
}

export async function create(destination) {
  const [result] = await db.execute(
    "INSERT INTO destinations (name, country, season) VALUES (?, ?, ?)",
    [destination.name, destination.country, destination.season]
  );
  return result.insertId;
}

export async function update(destId, destination) {
  const [result] = await db.execute(
    "UPDATE destinations SET name = ?, country = ?, season = ? WHERE dest_id = ?",
    [destination.name, destination.country, destination.season, destId]
  );
  return result.affectedRows > 0;
}

export async function deleteById(destId) {
  const [result] = await db.execute("DELETE FROM destinations WHERE dest_id = ?", [destId]);
  return result.affectedRows > 0;
}

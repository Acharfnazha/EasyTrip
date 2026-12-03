import db from "../utils/database.js";

export async function listTableNames() {
  const [rows] = await db.query(
    `SELECT TABLE_NAME AS name
     FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
     ORDER BY TABLE_NAME`
  );
  return rows.map((row) => row.name);
}

export async function getDatabaseName() {
  const [rows] = await db.query("SELECT DATABASE() AS name");
  return rows[0].name;
}

export async function countRows(table) {
  const [rows] = await db.query("SELECT COUNT(*) AS total FROM ??", [table]);
  return rows[0].total;
}

export async function findColumns(table) {
  const [rows] = await db.query(
    `SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type, IS_NULLABLE AS nullable,
            COLUMN_KEY AS columnKey, COLUMN_DEFAULT AS defaultValue, EXTRA AS extra
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
     ORDER BY ORDINAL_POSITION`,
    [table]
  );
  return rows;
}

export async function findForeignKeys(table) {
  const [rows] = await db.query(
    `SELECT COLUMN_NAME AS columnName, REFERENCED_TABLE_NAME AS refTable,
            REFERENCED_COLUMN_NAME AS refColumn
     FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND REFERENCED_TABLE_NAME IS NOT NULL`,
    [table]
  );
  return rows;
}

export async function findRows(table, keyColumns, newestFirst, limit, offset) {
  const direction = newestFirst ? "DESC" : "ASC";
  const orderBy = keyColumns.length > 0
    ? "ORDER BY " + keyColumns.map(() => "?? " + direction).join(", ")
    : "";
  const [rows] = await db.query(
    { sql: `SELECT * FROM ?? ${orderBy} LIMIT ? OFFSET ?`, dateStrings: true },
    [table, ...keyColumns, limit, offset]
  );
  return rows;
}

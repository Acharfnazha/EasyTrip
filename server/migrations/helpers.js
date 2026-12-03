export function createHelpers(connection) {
  async function scalar(sql, values = []) {
    const [rows] = await connection.query(sql, values);
    return rows.length > 0 ? Object.values(rows[0])[0] : null;
  }

  const helpers = {
    connection,

    async query(sql, values = []) {
      const [rows] = await connection.query(sql, values);
      return rows;
    },

    async tableExists(table) {
      return Boolean(await scalar(
        "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?",
        [table]
      ));
    },

    async columnExists(table, column) {
      return Boolean(await scalar(
        "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?",
        [table, column]
      ));
    },

    async columnType(table, column) {
      return scalar(
        "SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?",
        [table, column]
      );
    },

    async indexExists(table, index) {
      return Boolean(await scalar(
        "SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?",
        [table, index]
      ));
    },

    async constraintExists(table, name) {
      return Boolean(await scalar(
        `SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
         WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = ?`,
        [table, name]
      ));
    },

    async addColumn(table, column, definition) {
      if (await helpers.columnExists(table, column)) return false;
      await connection.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
      return true;
    },

    async modifyColumn(table, column, definition, wantedType) {
      const current = String(await helpers.columnType(table, column) || "").replace(/\s/g, "").toLowerCase();
      if (wantedType && current === wantedType.replace(/\s/g, "").toLowerCase()) return false;
      await connection.query(`ALTER TABLE \`${table}\` MODIFY COLUMN \`${column}\` ${definition}`);
      return true;
    },

    async addIndex(table, index, sql) {
      if (await helpers.indexExists(table, index)) return false;
      await connection.query(`ALTER TABLE \`${table}\` ADD ${sql}`);
      return true;
    },

    async addConstraint(table, name, sql) {
      if (await helpers.constraintExists(table, name)) return false;
      await connection.query(`ALTER TABLE \`${table}\` ADD CONSTRAINT \`${name}\` ${sql}`);
      return true;
    },

    async dropConstraint(table, name, kind = "CHECK") {
      if (!(await helpers.constraintExists(table, name))) return false;
      await connection.query(`ALTER TABLE \`${table}\` DROP ${kind} \`${name}\``);
      return true;
    },

    async createTable(table, body) {
      if (await helpers.tableExists(table)) return false;
      await connection.query(`CREATE TABLE \`${table}\` (${body}) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
      return true;
    },
  };
  return helpers;
}

import mysql from "mysql2/promise";
import config from "../config.js";

// On Vercel each function instance keeps its own small pool. Idle connections are closed after
// a minute, well before cloud databases drop them (TiDB Cloud closes idle ones after ~5 minutes).
const pool = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  ssl: config.db.ssl,
  charset: "utf8mb4",
  connectionLimit: Number(process.env.DB_POOL_SIZE) || (config.onVercel ? 5 : 10),
  maxIdle: config.onVercel ? 2 : undefined,
  idleTimeout: 60 * 1000,
  enableKeepAlive: true,
});

// TiDB refuses "LIMIT ?" in server-side prepared statements ("Incorrect arguments to LIMIT").
// There, execute() runs as query(): mysql2 then escapes and fills in the values itself, which
// is just as safe against SQL injection. Local MySQL keeps using real prepared statements.
if (!config.dbPreparedStatements) {
  const useQuery = (target) => {
    target.execute = target.query.bind(target);
    return target;
  };
  useQuery(pool);
  const getConnection = pool.getConnection.bind(pool);
  pool.getConnection = async () => useQuery(await getConnection());
}

if (config.onVercel) {
  // Lets Vercel close idle connections cleanly before it pauses a function instance.
  // (It needs mysql2's own pool, which the promise pool wraps as pool.pool.)
  import("@vercel/functions")
    .then(({ attachDatabasePool }) => attachDatabasePool(pool.pool))
    .catch((error) => console.error(`The database pool could not be attached (${error.message}).`));
}

let tidb = null;
export async function isTiDB() {
  if (tidb === null) {
    const [[row]] = await pool.query("SELECT VERSION() AS version");
    tidb = /tidb/i.test(String(row.version));
  }
  return tidb;
}

export function escapeLike(text) {
  return text.replace(/[\\%_]/g, "\\$&");
}

export function explainDatabaseError(error) {
  if (error.code === "ECONNREFUSED") {
    return "MySQL is not running, or DB_HOST and DB_PORT in .env are wrong.";
  }
  if (error.code === "ER_ACCESS_DENIED_ERROR") {
    return "MySQL refused the login. Check DB_USER and DB_PASSWORD in .env.";
  }
  if (error.code === "ER_BAD_DB_ERROR" || error.code === "ER_NO_SUCH_TABLE") {
    return "The database is not set up yet. Load database/schema.sql and database/seed.sql into MySQL, then run npm run migrate.";
  }
  if (error.code === "HANDSHAKE_NO_SSL_SUPPORT" || /secure transport|SSL|TLS/i.test(error.message || "")) {
    return `The database needs an encrypted connection. Set DB_SSL=true (${error.message}).`;
  }
  return error.message;
}

export default pool;

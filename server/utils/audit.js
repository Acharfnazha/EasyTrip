import db from "./database.js";

function clientIp(req) {
  return req ? String(req.ip || (req.socket && req.socket.remoteAddress) || "").slice(0, 45) || null : null;
}

export async function audit(req, action, targetType, targetId, details, connection) {
  const actor = req && req.user ? req.user : null;
  const runner = connection || db;
  try {
    await runner.execute(
      `INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details, ip_address)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [actor ? actor.user_id : null, actor ? actor.role : "system", action, targetType || null,
       targetId === undefined || targetId === null ? null : String(targetId),
       details ? JSON.stringify(details) : null, clientIp(req)]
    );
  } catch (error) {
    if (connection) throw error;
    console.error(`An audit entry could not be written (${error.code || error.message}).`);
  }
}

export async function findAuditLogs(filters) {
  const conditions = [];
  const values = [];
  if (filters.action) { conditions.push("l.action LIKE ?"); values.push(filters.action.replace(/[%_\\]/g, "\\$&") + "%"); }
  if (filters.actorId) { conditions.push("l.actor_id = ?"); values.push(filters.actorId); }
  if (filters.targetType) { conditions.push("l.target_type = ?"); values.push(filters.targetType); }
  if (filters.targetId) { conditions.push("l.target_id = ?"); values.push(String(filters.targetId)); }
  const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
  const offset = (filters.page - 1) * filters.limit;
  const [[{ total }]] = await db.execute(`SELECT COUNT(*) AS total FROM audit_logs l ${where}`, values);
  const [rows] = await db.execute(
    `SELECT l.audit_id, l.actor_id, l.actor_role, l.action, l.target_type, l.target_id, l.details,
            l.ip_address, l.created_at, u.email AS actor_email
     FROM audit_logs l LEFT JOIN users u ON u.user_id = l.actor_id
     ${where}
     ORDER BY l.audit_id DESC
     LIMIT ? OFFSET ?`,
    [...values, filters.limit, offset]
  );
  return { rows, total };
}

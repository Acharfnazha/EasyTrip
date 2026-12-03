// Keeps the files that people upload: stay photos, identity document photos and selfies.
//
// "disk" (the default on your computer) writes them in folders, exactly as before.
// "database" (the default on Vercel) writes them in the stored_files table, because a Vercel
// function can't keep files: its disk is read-only and is thrown away after the request.
// Big files are split in 1 MB parts, so they fit in any MySQL-compatible database.
import fs from "fs";
import path from "path";
import config from "../config.js";
import db from "./database.js";

const PART_SIZE = 1024 * 1024;

function diskStore(folder) {
  let ready = false;
  const ensure = () => {
    if (!ready) {
      fs.mkdirSync(folder, { recursive: true });
      ready = true;
    }
  };
  ensure();
  const fileOf = (name) => path.join(folder, path.basename(name));

  return {
    kind: "disk",
    folder,

    async write(name, buffer, { privateFile = false } = {}) {
      ensure();
      await fs.promises.writeFile(fileOf(name), buffer, privateFile ? { flag: "wx", mode: 0o600 } : { flag: "wx" });
    },

    async read(name) {
      try {
        return await fs.promises.readFile(fileOf(name));
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    },

    async remove(name) {
      try {
        await fs.promises.unlink(fileOf(name));
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    },

    async rename(from, to) {
      try {
        await fs.promises.rename(fileOf(from), fileOf(to));
        return true;
      } catch (error) {
        if (error.code === "ENOENT") return false;
        throw error;
      }
    },

    // Every file with its age in milliseconds.
    async list() {
      const names = await fs.promises.readdir(folder).catch(() => []);
      const files = [];
      for (const name of names) {
        const stats = await fs.promises.stat(fileOf(name)).catch(() => null);
        if (stats && stats.isFile()) files.push({ name, ageMs: Date.now() - stats.mtimeMs });
      }
      return files;
    },
  };
}

// Writes one file in the stored_files table, in 1 MB parts. The connection must be in a
// transaction (also used by server/scripts/copy-to-cloud.js).
export async function insertStoredFile(connection, area, name, buffer) {
  const file = path.basename(name);
  const parts = Math.max(1, Math.ceil(buffer.length / PART_SIZE));
  for (let part = 0; part < parts; part++) {
    await connection.execute(
      "INSERT INTO stored_files (area, name, part, parts, size, data) VALUES (?, ?, ?, ?, ?, ?)",
      [area, file, part, parts, buffer.length, buffer.subarray(part * PART_SIZE, (part + 1) * PART_SIZE)]
    );
  }
}

function databaseStore(area) {
  return {
    kind: "database",
    area,

    async write(name, buffer) {
      const connection = await db.getConnection();
      try {
        await connection.beginTransaction();
        await insertStoredFile(connection, area, name, buffer);
        await connection.commit();
      } catch (error) {
        await connection.rollback().catch(() => {});
        throw error;
      } finally {
        connection.release();
      }
    },

    async read(name) {
      const [rows] = await db.execute(
        "SELECT part, parts, data FROM stored_files WHERE area = ? AND name = ? ORDER BY part",
        [area, path.basename(name)]
      );
      if (rows.length === 0 || rows.length !== rows[0].parts) return null;
      return Buffer.concat(rows.map((row) => row.data));
    },

    async remove(name) {
      await db.execute("DELETE FROM stored_files WHERE area = ? AND name = ?", [area, path.basename(name)]);
    },

    async rename(from, to) {
      const [result] = await db.execute(
        "UPDATE stored_files SET name = ? WHERE area = ? AND name = ?",
        [path.basename(to), area, path.basename(from)]
      );
      return result.affectedRows > 0;
    },

    async list() {
      const [rows] = await db.execute(
        "SELECT name, TIMESTAMPDIFF(SECOND, created_at, NOW()) AS age FROM stored_files WHERE area = ? AND part = 0",
        [area]
      );
      return rows.map((row) => ({ name: row.name, ageMs: Number(row.age) * 1000 }));
    },
  };
}

// area: the name used in the database. folder: the folder used on disk.
export function createStore(area, folder) {
  if (config.storageDriver === "database") return databaseStore(area);
  if (config.storageDriver !== "disk") {
    console.warn(`STORAGE_DRIVER="${config.storageDriver}" is unknown: the files are kept on disk.`);
  }
  return diskStore(folder);
}

export const usesDatabaseStorage = config.storageDriver === "database";

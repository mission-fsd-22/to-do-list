import mysql from "mysql2/promise";

export function createDb(config) {
  return mysql.createPool({
    ...config.db,
    waitForConnections: true,
    connectionLimit: 10,
    connectTimeout: 3000,
    namedPlaceholders: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: "Z",
  });
}

export async function probeDb(pool) {
  const [rows] = await pool.query("SELECT 1 AS alive");
  return Number(rows[0]?.alive) === 1;
}

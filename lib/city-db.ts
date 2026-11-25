import { Pool } from "pg";

let pool: Pool | undefined;

export function getCityDb(): Pool {
  if (!pool) {
    const raw = process.env.CITY_DATABASE_URL ?? "";
    let url: URL;
    try { url = new URL(raw); }
    catch { throw new Error("CITY database URL missing."); }
    if (!["postgresql:", "postgres:"].includes(url.protocol) ||
        url.pathname !== "/iluma_city" || !url.hostname ||
        url.username !== "city_user") {
      throw new Error("Refusing to connect persistent CITY data to a non-CITY database.");
    }
    pool = new Pool({
      connectionString: raw,
      max: 3,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
    });
  }
  return pool;
}

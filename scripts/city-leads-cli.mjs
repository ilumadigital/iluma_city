// Run in the isolated CITY tools container, never against Finance/Keycloak.
import { readFile } from "node:fs/promises";
import pg from "pg";
const { Pool } = pg;

const command = process.argv[2] ?? "";
const raw = process.env.CITY_DATABASE_URL ?? "";
let url;
try { url = new URL(raw); }
catch { throw new Error("Missing CITY_DATABASE_URL."); }
if (!["postgresql:", "postgres:"].includes(url.protocol) ||
    url.pathname !== "/iluma_city" || url.username !== "city_user" ||
    !url.hostname) {
  throw new Error("STOP: Refusing non-CITY PostgreSQL connection.");
}
const pool = new Pool({ connectionString: raw, max: 1, connectionTimeoutMillis: 5000 });
let client;
try {
  client = await pool.connect();
  if (command === "migrate") {
    const check = await client.query("SELECT to_regclass('public.user') AS users");
    if (!check.rows[0]?.users) throw new Error("Run Better Auth migration first.");
    const sql = await readFile(new URL("../db/0002_city_leads.sql", import.meta.url), "utf8");
    await client.query(sql);
    console.log("CITY LEADS MIGRATION: PASS (separate iluma_city database).");
  } else if (command === "activities-migrate") {
    const check = await client.query("SELECT to_regclass('public.city_leads') AS leads");
    if (!check.rows[0]?.leads) throw new Error("Migrate CITY Leads first.");
    const sql = await readFile(new URL("../db/0003_city_quick_log.sql", import.meta.url), "utf8");
    await client.query(sql);
    console.log("CITY QUICK LOG MIGRATION: PASS (isolated iluma_city).");
  } else if (command === "bootstrap") {
    const flag = process.argv[3] ?? "";
    const email = process.argv[4] ?? "";
    if (flag !== "--email" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error("Usage: node scripts/city-leads-cli.mjs bootstrap --email ADMIN_EMAIL");
    }
    await client.query("BEGIN");
    try {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('iluma-city-org-bootstrap'))");
      const user = await client.query('SELECT id, role FROM "user" WHERE lower(email) = lower($1)', [email]);
      if (user.rowCount !== 1 || user.rows[0].role !== "admin") {
        throw new Error("The chosen email must already be the CITY Better Auth admin.");
      }
      const org = await client.query("SELECT id FROM city_organizations WHERE slug='iluma'");
      if (org.rowCount) {
        const owner = await client.query(
          "SELECT user_id FROM city_organization_members WHERE organization_id=$1 AND role='owner'",
          [org.rows[0].id]
        );
        if (owner.rowCount !== 1 || owner.rows[0].user_id !== user.rows[0].id) {
          throw new Error("An ILUMA organization exists with a different owner: manual review required.");
        }
        console.log("CITY ORG BOOTSTRAP: already set for the same admin; unchanged.");
      } else {
        const added = await client.query(
          "INSERT INTO city_organizations(slug,name) VALUES ('iluma','ILUMA Digital') RETURNING id"
        );
        await client.query(
          "INSERT INTO city_organization_members(organization_id,user_id,role) VALUES($1,$2,'owner')",
          [added.rows[0].id, user.rows[0].id]
        );
        console.log("CITY ORG BOOTSTRAP: PASS, initial owner granted.");
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  } else {
    throw new Error("Usage: node scripts/city-leads-cli.mjs migrate|bootstrap --email ADMIN_EMAIL");
  }
} catch (err) {
  console.error("CITY LEADS STOP:", err instanceof Error ? err.message : "Unknown error");
  process.exitCode = 1;
} finally {
  client?.release();
  await pool.end();
}

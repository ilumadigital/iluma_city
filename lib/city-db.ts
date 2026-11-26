import 'server-only';
import { Pool } from 'pg';

let crmPool: Pool | undefined;
let authPool: Pool | undefined;

function restrictedPool(connectionString: string, label: string): Pool {
  return new Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 10000,
    application_name: label,
  });
}

// Separate read/write runtime identities. Neither may be a PostgreSQL
// superuser nor have BYPASSRLS; use independent secrets, not city_user.
export function getCityPool(): Pool {
  const url = process.env.CITY_CRM_DATABASE_URL;
  if (!url) throw new Error('CITY_CRM_DATABASE_NOT_CONFIGURED');
  if (!crmPool) crmPool = restrictedPool(url, 'iluma-city-crm');
  return crmPool;
}

export function getAuthPool(): Pool {
  const url = process.env.CITY_AUTH_DATABASE_URL;
  if (!url) throw new Error('CITY_AUTH_DATABASE_NOT_CONFIGURED');
  if (!authPool) authPool = restrictedPool(url, 'iluma-city-auth');
  return authPool;
}

// Intended for both Better Auth and CRM handlers before any use of the
// connection. The CRM transaction also performs its own privilege check.
export async function assertRestrictedPool(pool: Pool): Promise<void> {
  const result = await pool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
    'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user'
  );
  if (result.rows.length !== 1 || result.rows[0].rolsuper || result.rows[0].rolbypassrls) {
    throw new Error('CITY_RUNTIME_DB_ROLE_HAS_ELEVATED_PRIVILEGES');
  }
}

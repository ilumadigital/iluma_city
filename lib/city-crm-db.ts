import 'server-only';
import { Pool } from 'pg';

let pool: Pool | undefined;

/** Dedicated restricted CRM connection. Never reuse the Better Auth DSN. */
export function getCityPool(): Pool {
  if (pool) return pool;
  const raw = process.env.CITY_CRM_DATABASE_URL;
  if (!raw) throw new Error('CITY_CRM_DATABASE_NOT_CONFIGURED');
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('INVALID_CITY_CRM_DATABASE_URL'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      url.hostname !== 'db' || url.pathname !== '/iluma_city' ||
      decodeURIComponent(url.username) !== 'city_crm_app') {
    throw new Error('REFUSING_NON_RESTRICTED_CRM_DATABASE_IDENTITY');
  }
  pool = new Pool({
    connectionString: raw,
    max: 3,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    application_name: 'iluma-city-crm'
  });
  return pool;
}

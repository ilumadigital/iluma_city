import 'server-only';
import { Pool } from 'pg';

let pool: Pool | undefined;

// Private server-side pool only. No credentials are ever returned to the browser.
export function getCityPool(): Pool {
  if (!process.env.DATABASE_URL) throw new Error('CITY_DATABASE_NOT_CONFIGURED');
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 5,
      connectionTimeoutMillis: 3000,
      idleTimeoutMillis: 10000,
      application_name: 'iluma-city',
    });
  }
  return pool;
}

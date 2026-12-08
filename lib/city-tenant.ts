import 'server-only';
import type { PoolClient } from 'pg';
import { getCityPool } from '@/lib/city-crm-db';

type Role = 'owner' | 'admin' | 'sales' | 'operations' | 'finance' | 'viewer';
type Member = { organization_id: string; role: Role };

export class CityAccessError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function withCityTenant<T>(
  authUserId: string,
  requestedOrganization: string | null,
  mode: 'read' | 'write' | 'finance',
  operation: (client: PoolClient, organizationId: string, role: Role) => Promise<T>
): Promise<T> {
  if (!authUserId) throw new CityAccessError(401, 'Unauthorized');
  if (requestedOrganization && !uuidRe.test(requestedOrganization)) {
    throw new CityAccessError(400, 'Invalid organization');
  }
  const client = await getCityPool().connect();
  try {
    await client.query('BEGIN');
    // Defense in depth: superusers and BYPASSRLS roles ignore tenant policies.
    // Fail closed even if CITY_CRM_ENABLED was enabled by mistake.
    const privilegeCheck = await client.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user'
    );
    if (privilegeCheck.rows.length !== 1 || privilegeCheck.rows[0].rolsuper || privilegeCheck.rows[0].rolbypassrls) {
      throw new CityAccessError(503, 'CRM database role is not restricted');
    }
    // Local to this transaction, cleared on COMMIT/ROLLBACK.
    await client.query("SELECT set_config('app.city_user_id',$1,true)", [authUserId]);
    const memberships = await client.query<Member>(
      requestedOrganization
        ? 'SELECT organization_id::text, role FROM city_crm.members WHERE auth_user_id=$1 AND organization_id=$2::uuid'
        : 'SELECT organization_id::text, role FROM city_crm.members WHERE auth_user_id=$1 ORDER BY created_at LIMIT 2',
      requestedOrganization ? [authUserId, requestedOrganization] : [authUserId]
    );
    if (!memberships.rows.length) throw new CityAccessError(403, 'No CITY membership');
    if (!requestedOrganization && memberships.rows.length > 1) {
      throw new CityAccessError(409, 'Specify x-city-organization-id');
    }
    const { organization_id, role } = memberships.rows[0];
    if (mode === 'write' && !['owner', 'admin', 'sales'].includes(role)) {
      throw new CityAccessError(403, 'Insufficient role');
    }
    if (mode === 'finance' && !['owner', 'admin', 'finance'].includes(role)) {
      throw new CityAccessError(403, 'Απαιτείται πρόσβαση στα οικονομικά.');
    }
    await client.query("SELECT set_config('app.city_org_id',$1,true)", [organization_id]);
    const result = await operation(client, organization_id, role);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* connection will be released */ }
    throw error;
  } finally {
    client.release();
  }
}

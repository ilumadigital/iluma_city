import 'server-only';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { calendarAccess } from './city-calendar';
import { athensDay } from './city-live-fields';
import { activeRenewals } from './city-renewal-calendar';
import { mirrorRenewals, type CalendarSource } from './city-renewal-google';
import { decryptIntegrationCredentials } from './city-settings-crypto';
import { CityAccessError, withCityTenant } from './city-tenant';

export async function renewalSource(db: PoolClient, org: string, today: string): Promise<CalendarSource> {
  const services = await activeRenewals(db, org, today);
  // RLS hides deleted services. Only an explicit deletion record or change
  // of state authorises retirement of a managed future Google entry.
  const retired = (await db.query<CalendarSource['retired'][number]>(
    `SELECT s.id,CASE WHEN c.deleted_at IS NULL THEN s.version END AS version
       FROM city_crm.financial_subscriptions s
       JOIN city_crm.clients c ON c.organization_id=s.organization_id AND c.id=s.client_id
      WHERE s.organization_id=$1 AND s.kind IN ('domain','hosting')
        AND (s.state<>'active' OR c.deleted_at IS NOT NULL)
      UNION ALL SELECT target AS id,NULL::integer FROM city_crm.record_deletions
      WHERE organization_id=$1 AND kind='renewal'
      ORDER BY id`, [org],
  )).rows;
  return { today, services, retired };
}

// As for lead follow-ups, the restricted automation account does not get
// access to OAuth credentials. Recheck the initiating operator's current
// membership and both permissions in this organisation before each sync.
export async function renewalOperators(db: PoolClient, org: string) {
  const { rows } = await db.query<{ actor: string }>(
    `SELECT actor_user_id AS actor FROM city_crm.financial_changes
      WHERE organization_id=$1 AND (
        (action='subscription_created' AND after_state->>'kind' IN ('domain','hosting'))
        OR action='subscription_renewed'
        OR (action IN ('subscription_state','subscription_restored') AND before_state->>'kind' IN ('domain','hosting'))
      ) GROUP BY actor_user_id ORDER BY max(created_at) DESC`, [org],
  );
  return rows.map(({ actor }) => actor);
}

const running = new Set<string>();
const confirmed = new Map<string, { fingerprint: string; until: number }>();

export async function syncRenewalCalendar(worker: string, org: string) {
  if (running.has(org)) return;
  running.add(org);
  try {
    const operators = await withCityTenant(worker, org, 'finance', async (db, id, role) => {
      if (role !== 'finance') return [worker];
      const configured = process.env.CITY_RENEWAL_CALENDAR_ACTOR;
      if (configured) return [configured];
      return (await renewalOperators(db, id)).filter((actor) => actor !== worker);
    });
    for (const actor of operators) {
      const job = await withCityTenant(actor, org, 'finance', async (db, id, role) => {
        if (role !== 'owner' && role !== 'admin') return null;
        const connection = (await db.query<{ encrypted: string; revision: string }>(
          'SELECT encrypted, updated_at::text AS revision FROM city_crm.calendar_connection WHERE organization_id=$1',
          [id],
        )).rows[0];
        if (!connection) return null;
        const source = await renewalSource(db, id, athensDay(new Date()));
        return { connection, source };
      }).catch((issue) => {
        if (issue instanceof CityAccessError && issue.status === 403) return null;
        throw issue;
      });
      if (!job) continue;
      const { connection, source } = job;
      if (!source.services.length && !source.retired.length) return;
      const fingerprint = createHash('sha256').update(JSON.stringify([connection.revision, source])).digest('hex');
      const last = confirmed.get(org);
      if (last && last.fingerprint === fingerprint && last.until > Date.now()) return;
      // No remote I/O inside a transaction. The cache only skips unchanged
      // snapshots. A change, restart or incomplete batch triggers a fresh comparison.
      confirmed.delete(org);
      const access = await calendarAccess(decryptIntegrationCredentials(org, 'calendar', connection.encrypted));
      if (await mirrorRenewals(access, org, source))
        confirmed.set(org, { fingerprint, until: Date.now() + 15 * 60000 });
      return;
    }
  } finally {
    running.delete(org);
  }
}

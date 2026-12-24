import 'server-only';
import type { PoolClient } from 'pg';
import { workSql, type Work } from './city-agenda';
import { calendarCancellations } from './city-calendar-cancellations';
import { linkedEvent, loadMeetings } from './city-lead-meetings';
import { withCityTenant } from './city-tenant';

// Bound the worker's Google requests. Rotate across upcoming appointments, even
// when nobody has a contact screen open. The interactive check has no batch limit.
export async function upcomingBookings(db: PoolClient, org: string) {
  const {
    rows: [connection],
  } = await db.query<{ encrypted: string; revision: string }>(
    'SELECT encrypted, updated_at::text AS revision FROM city_crm.calendar_connection WHERE organization_id=$1',
    [org],
  );
  if (!connection) return;
  const { rows } = await db.query<Work>(
    `WITH scheduled AS (
       ${workSql} AND w.kind='calendar' AND w.stage='Ραντεβού'
         AND (w.lead_id IS NOT NULL OR w.client_id IS NOT NULL)
         AND w.due_at >= (now() AT TIME ZONE 'Europe/Athens')::date
     )
     SELECT * FROM scheduled ORDER BY due,id LIMIT 12
     OFFSET 12 * (floor(extract(epoch FROM now())/60)::bigint %
       (SELECT greatest(1,(count(*)+11)/12) FROM scheduled))`,
    [org],
  );
  return {
    org,
    connection,
    rows: rows.filter((w) => linkedEvent(org, w)).map((w) => ({ ...w, target: w.id })),
  };
}

export async function syncCalendarBookings(actor: string, org: string) {
  // The financial worker only reads credentials if its own membership allows it.
  const source = await withCityTenant(actor, org, 'finance', (db, id) => upcomingBookings(db, id));
  if (source?.rows.length) await loadMeetings(source, false, calendarCancellations(actor, org));
}

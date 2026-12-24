import 'server-only';
import type { PoolClient } from 'pg';
import { withCityTenant } from './city-tenant';

type Cancelled = { id: string; version: number };
export type OnCancellation = (items: Cancelled[], revision: string) => Promise<void>;

// Only a verified Calendar response may retire a scheduled booking. A concurrent
// staff edit, a different connection or a previous sync takes precedence.
export async function recordCancellations(db: PoolClient, org: string, items: Cancelled[], revision: string) {
  if (!items.length) return 0;
  const result = await db.query(
    `WITH changed AS (
       UPDATE city_crm.work_items w
          SET archived=true, stage='Ακυρώθηκε', version=w.version+1, changed_at=clock_timestamp()
         FROM jsonb_to_recordset($2::jsonb) AS seen(id uuid, version int)
        WHERE w.organization_id=$1 AND w.id=seen.id AND w.version=seen.version
          AND w.kind='calendar' AND w.stage='Ραντεβού' AND NOT w.archived
          AND EXISTS (SELECT 1 FROM city_crm.calendar_connection c
                       WHERE c.organization_id=w.organization_id AND c.updated_at::text=$3)
        RETURNING w.*
     )
     INSERT INTO city_crm.work_history(organization_id,item_id,version,snapshot)
     SELECT organization_id,id,version,to_jsonb(changed) || '{"cancelled_by":"google"}'::jsonb
       FROM changed`,
    [org, JSON.stringify(items.map(({ id, version }) => ({ id, version }))), revision],
  );
  return result.rowCount ?? 0;
}

// Google calls run outside DB transactions. Re-check the caller's role on write.
// No Google deletion, invitation or customer notification is queued by this sync.
export function calendarCancellations(actor: string, org: string): OnCancellation {
  return async (items, revision) => {
    if (!items.length) return;
    await withCityTenant(actor, org, 'write', (db) => recordCancellations(db, org, items, revision));
  };
}

import 'server-only';
import { book, contactEvent } from './city-calendar';
import { decryptIntegrationCredentials } from './city-settings-crypto';
import { withCityTenant } from './city-tenant';
import { wakeLeadContacts } from './city-lead-followup';

// Lease in one short transaction. No database locks while calling Google.
// If the server exits before recording the result, the next attempt uses the same event ID.
export async function syncLeadCalendar(actor: string, org: string, lead?: string) {
  const jobs = await withCityTenant(
    actor,
    org,
    'write',
    async (db) =>
      (
        await db.query(
          `
  WITH pending AS (
   SELECT id FROM city_crm.lead_followups
   WHERE organization_id=$1 AND cancelled_at IS NULL AND sync_after<=now() AND ($2::uuid IS NULL OR lead_id=$2)
   ORDER BY sync_after,id LIMIT 5 FOR UPDATE SKIP LOCKED
  )
  UPDATE city_crm.lead_followups f SET lease=gen_random_uuid(),attempts=attempts+1,sync_after=now()+interval '2 minutes'
  FROM pending p,city_crm.calendar_connection c
  WHERE f.organization_id=$1 AND f.id=p.id AND c.organization_id=f.organization_id
  RETURNING f.id,f.lease,f.company_name,f.lead_id,f.contact_on::text,f.service,f.callback_phone,to_char(f.callback_at,'YYYY-MM-DD"T"HH24:MI') AS callback_at,c.encrypted
 `,
          [org, lead ?? null],
        )
      ).rows,
  );
  const results = await Promise.allSettled(
    jobs.map(async (job) => {
      const event = contactEvent(org, job);
      const credentials = decryptIntegrationCredentials(org, 'calendar', job.encrypted);
      const url = (await book(event, credentials)).url;
      // If the lead changed during creation, Calendar asks the user what to do.
      // A change of status must never authorize deletion from Google.
      await withCityTenant(actor, org, 'write', (db) =>
        db.query(
          `
    UPDATE city_crm.lead_followups SET lease=NULL,google_url=$4,
      sync_after=CASE WHEN cancelled_at IS NOT NULL AND $4::text IS NOT NULL THEN now() END
    WHERE organization_id=$1 AND id=$2 AND lease=$3`,
          [org, job.id, job.lease, url],
        ),
      );
    }),
  );
  if (results.some((r) => r.status === 'rejected')) console.warn('CITY_CONTACT_CALENDAR_RETRY');
}

// Recheck the initiating membership. The financial worker itself has no access to OAuth tokens.
export async function activateLeadContacts(worker: string, org: string, sync: boolean) {
  const users = await withCityTenant(worker, org, 'finance', async (db, _, role) => {
    const rows = (
      await db.query(
        `
     SELECT DISTINCT scheduled_by FROM city_crm.lead_followups WHERE organization_id=$1 AND
       ((wake_at<=now() AND activated_at IS NULL AND cancelled_at IS NULL) OR ($2 AND cancelled_at IS NULL AND sync_after<=now()))`,
        [org, sync],
      )
    ).rows;
    if (rows.length && role !== 'finance') return [worker];
    return rows.map((row) => String(row.scheduled_by));
  });
  for (const user of users) {
    try {
      await withCityTenant(user, org, 'write', (db) => wakeLeadContacts(db, org));
      return sync ? user : null;
    } catch {
      console.warn('CITY_CONTACT_WORKER_RETRY');
    }
  }
}

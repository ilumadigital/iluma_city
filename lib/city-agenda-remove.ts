import 'server-only';
import type { PoolClient } from 'pg';
import { contactSql, workSql, workIncludingArchive, reviewWhere, type Contact, type Work } from './city-agenda';
import { calendarAccess, contactEvent } from './city-calendar';
import { linkedEvent } from './city-lead-meetings';
import { decryptIntegrationCredentials } from './city-settings-crypto';
import { CityAccessError, withCityTenant } from './city-tenant';
import { deleteTodo } from './city-work';
import { financialId, financialText, financialVersion } from './city-financial-fields';

const stale = () => new CityAccessError(409, 'Η εγγραφή άλλαξε. Έλεγξε ξανά το ημερολόγιο.');
export async function assertNotBooking(db: PoolClient, org: string, leadId: string) {
  const lock = await db.query(
    'SELECT 1 FROM city_crm.calendar_bookings WHERE organization_id=$1 AND lead_id=$2 AND expires>now()',
    [org, leadId],
  );
  if (lock.rowCount) throw new CityAccessError(409, 'Η συνάντηση αποθηκεύεται. Δοκίμασε ξανά σε λίγο.');
}
export type Removal = { kind: 'calendar' | 'contact'; target: string };
async function storeRemoval(
  db: PoolClient,
  org: string,
  reason: string,
  id: Removal,
  googleId: string | null,
) {
  await db.query(
    'INSERT INTO city_crm.calendar_removals (organization_id,kind,target,reason,google_id) VALUES ($1,$2,$3,$4,$5)',
    [org, id.kind, id.target, reason, googleId],
  );
  return googleId ? [id] : [];
}

async function removeWork(db: PoolClient, org: string, w: Work, reason: string, google: boolean) {
  const event = w.lead_id ? linkedEvent(org, w) : null;
  if (google && !event) throw stale();
  const update = await db.query(
    `UPDATE city_crm.work_items SET archived=true,stage='Ακυρώθηκε',version=version+1,changed_at=clock_timestamp()
 WHERE organization_id=$1 AND id=$2 AND version=$3 AND kind='calendar'`,
    [org, w.id, w.version],
  );
  if (!update.rowCount) throw stale();
  return storeRemoval(db, org, reason, { kind: 'calendar', target: w.id }, google && event ? event.id : null);
}

async function removeContact(db: PoolClient, org: string, c: Contact, reason: string, google: boolean) {
  if (c.busy) throw new CityAccessError(409, 'Γίνεται συγχρονισμός της επικοινωνίας. Δοκίμασε σε λίγο.');
  // Cancel the automatic wake-up and its worker job before changing lead status.
  const change = await db.query(
    `UPDATE city_crm.lead_followups SET cancelled_at=now(),sync_after=NULL,lease=NULL
 WHERE organization_id=$1 AND id=$2 AND cancelled_at IS NULL`,
    [org, c.id],
  );
  if (!change.rowCount) throw stale();
  const linked = !!c.google_url || c.attempts > 0;
  return storeRemoval(
    db,
    org,
    reason,
    { kind: 'contact', target: c.id },
    google && linked ? contactEvent(org, c).id : null,
  );
}

// Called under the same lead row lock as deletion. No unrelated Google ID is accepted.
export async function removeLeadAgenda(db: PoolClient, org: string, lead: string, google: boolean) {
  await assertNotBooking(db, org, lead);
  const contacts = (await db.query<Contact>(contactSql + ' AND lead_id=$2 FOR UPDATE', [org, lead])).rows;
  const items = (
    await db.query<Work>(workSql + " AND w.kind='calendar' AND w.lead_id=$2 FOR UPDATE OF w", [org, lead])
  ).rows;
  const jobs: Removal[] = [];
  for (const c of contacts) jobs.push(...(await removeContact(db, org, c, 'Διαγραφή lead', google)));
  for (const w of items)
    jobs.push(...(await removeWork(db, org, w, 'Διαγραφή lead', google && !!linkedEvent(org, w))));
  return jobs;
}

export async function removeSlot(
  db: PoolClient,
  org: string,
  input: Record<string, unknown>,
): Promise<Removal[]> {
  const id = financialId(input.id),
    kind = input.kind;
  const google = input.google === true;
  if (kind !== 'calendar' && kind !== 'contact' && kind !== 'to-do') throw stale();
  if (input.action === 'retry' && kind !== 'to-do') return [{ kind, target: id }];
  if (input.action === 'resolve') {
    if (kind !== 'contact') throw stale();
    const {
      rows: [row],
    } = await db.query<Contact>(
      `UPDATE city_crm.lead_followups SET sync_after=NULL,lease=NULL
    WHERE ${reviewWhere} AND id=$2 RETURNING id,lead_id,contact_on::text,company_name,service`,
      [org, id],
    );
    if (!row) throw stale();
    return storeRemoval(
      db,
      org,
      'Ακύρωση επικοινωνίας από την καρτέλα lead',
      { kind, target: id },
      google ? contactEvent(org, row).id : null,
    );
  }
  const reason = financialText(input.reason, 500, 'Αιτιολογία', true);
  if (kind === 'to-do') {
    if (google) throw stale();
    await deleteTodo(db, org, input);
    return [];
  }
  const prior = await db.query(
    'SELECT google_id,confirmed_at FROM city_crm.calendar_removals WHERE organization_id=$1 AND kind=$2 AND target=$3',
    [org, kind, id],
  );
  if (prior.rowCount)
    return google && prior.rows[0].google_id && !prior.rows[0].confirmed_at ? [{ kind, target: id }] : [];
  if (kind === 'calendar') {
    const [w] = (
      await db.query<Work>(workIncludingArchive + " AND w.kind='calendar' AND w.id=$2 FOR UPDATE OF w", [org, id])
    ).rows;
    if (!w || w.version !== financialVersion(input.version)) throw stale();
    return removeWork(db, org, w, reason, google);
  }
  const lead = await db.query(
    `SELECT l.id FROM city_crm.leads l JOIN city_crm.lead_followups f ON
  (f.organization_id,f.lead_id)=(l.organization_id,l.id)
  WHERE f.organization_id=$1 AND f.id=$2 FOR UPDATE OF l`,
    [org, id],
  );
  const [c] = (await db.query<Contact>(contactSql + ' AND id=$2 FOR UPDATE', [org, id])).rows;
  if (!lead.rowCount || !c) throw stale();
  const jobs = await removeContact(db, org, c, reason, google);
  if (!c.activated_at)
    await db.query(
      `UPDATE city_crm.leads SET status='to_call',timer_started_at=now(),version=version+1,updated_at=now()
  WHERE organization_id=$1 AND id=$2 AND status='booked' AND client_id IS NULL AND deleted_at IS NULL`,
      [org, c.lead_id],
    );
  return jobs;
}

// Only committed opt-ins are eligible. Failed requests stay visible for explicit retry.
export async function finishRemovals(actor: string, org: string, jobs: Removal[]) {
  if (!jobs.length) return true;
  try {
    const pending = await withCityTenant(
      actor,
      org,
      'write',
      async (db) =>
        (
          await db.query(
            `
     SELECT r.target,r.kind,r.google_id,c.encrypted FROM city_crm.calendar_removals r
     LEFT JOIN city_crm.calendar_connection c USING(organization_id)
     JOIN jsonb_to_recordset($2::jsonb) AS j(kind text,target uuid) ON j.target=r.target AND j.kind=r.kind
     WHERE r.organization_id=$1 AND r.google_id IS NOT NULL AND r.confirmed_at IS NULL`,
            [org, JSON.stringify(jobs)],
          )
        ).rows,
    );
    if (!pending.length) return true;
    if (!pending[0].encrypted) return false;
    const { base, headers } = await calendarAccess(
      decryptIntegrationCredentials(org, 'calendar', pending[0].encrypted),
    );
    const signal = AbortSignal.timeout(10000);
    for (const row of pending) {
      const result = await fetch(base + '/' + row.google_id + '?sendUpdates=none', {
        headers,
        method: 'DELETE',
        redirect: 'error',
        cache: 'no-store',
        signal,
      });
      if (!result.ok && ![404, 410].includes(result.status)) return false;
      await withCityTenant(actor, org, 'write', (db) =>
        db.query(
          'UPDATE city_crm.calendar_removals SET confirmed_at=now() WHERE organization_id=$1 AND kind=$2 AND target=$3 AND google_id=$4',
          [org, row.kind, row.target, row.google_id],
        ),
      );
    }
    return true;
  } catch {
    return false;
  }
}

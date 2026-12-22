import 'server-only';
import { DateTime } from 'luxon';
import type { PoolClient } from 'pg';
import { CityAccessError } from './city-tenant';

const zone = 'Europe/Athens';

// Lock leads before contacts in all paths. Mark the contact first so the status
// trigger preserves the calendar entry when the scheduled return actually happens.
export async function wakeLeadContacts(db: PoolClient, org: string, lead?: string) {
  const result = await db.query(
    `
 WITH due AS (
  SELECT f.id FROM city_crm.lead_followups f JOIN city_crm.leads l
   ON (l.organization_id,l.id)=(f.organization_id,f.lead_id)
  WHERE f.organization_id=$1 AND f.activated_at IS NULL AND f.cancelled_at IS NULL
    AND f.wake_at<=now() AND ($2::uuid IS NULL OR l.id=$2)
    AND l.status='booked' AND l.client_id IS NULL AND l.deleted_at IS NULL
  ORDER BY f.wake_at,l.id FOR UPDATE OF l SKIP LOCKED
 ), activated AS (
  UPDATE city_crm.lead_followups f SET activated_at=now() FROM due
   WHERE f.organization_id=$1 AND f.id=due.id AND f.activated_at IS NULL AND f.cancelled_at IS NULL
   RETURNING f.lead_id,f.wake_at
 )
 UPDATE city_crm.leads l SET status='to_call',timer_started_at=a.wake_at,version=l.version+1,updated_at=now()
 FROM activated a WHERE l.organization_id=$1 AND l.id=a.lead_id`,
    [org, lead ?? null],
  );
  return result.rowCount;
}

export async function saveLeadContact(
  db: PoolClient,
  org: string,
  actor: string,
  id: string,
  key: string,
  input: Record<string, unknown>,
) {
  const schedule = input.action === 'schedule';
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (
    (!schedule && (input.action !== 'note' || !note)) ||
    note.length > 3000 ||
    (input.note !== undefined && typeof input.note !== 'string') ||
    note.includes('\0')
  )
    throw new CityAccessError(400, 'Συμπλήρωσε σημείωση έως 3.000 χαρακτήρες.');
  const service = typeof input.service === 'string' ? input.service.trim() : '';
  const date = DateTime.fromISO(String(input.on), { zone });
  if (
    schedule &&
    (!date.isValid ||
      date.toISODate() !== input.on ||
      !service ||
      service.length > 120 ||
      /[\r\n\0]/.test(service))
  )
    throw new CityAccessError(400, 'Συμπλήρωσε ημερομηνία και υπηρεσία.');
  const {
    rows: [lead],
  } = await db.query(
    `SELECT company_name,status,version,client_id,
   (now() AT TIME ZONE 'Europe/Athens')::date::text AS today
   FROM city_crm.leads WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE`,
    [org, id],
  );
  if (!lead) throw new CityAccessError(404, 'Το lead δεν είναι διαθέσιμο.');
  const {
    rows: [saved],
  } = await db.query(
    `SELECT lead_id,actor_user_id,kind,note,outcome,
      (SELECT note FROM city_crm.activities WHERE organization_id=$1 AND idempotency_key='contact-note-'||$2) AS memo
   FROM city_crm.activities WHERE organization_id=$1 AND idempotency_key=$2`,
    [org, key],
  );
  const description = schedule ? 'Επικοινωνία · ' + date.toISODate() + ' · ' + service : note;
  if (saved) {
    if (
      saved.lead_id !== id ||
      saved.actor_user_id !== actor ||
      saved.note !== description ||
      (schedule && (saved.memo || '') !== note) ||
      saved.outcome !== (schedule ? 'booked' : 'lead_note')
    )
      throw new CityAccessError(409, 'Η ενέργεια έχει ήδη καταχωριστεί.');
    return { scheduled: schedule };
  }
  if (schedule) {
    if (date.toISODate()! <= lead.today)
      throw new CityAccessError(400, 'Διάλεξε ημερομηνία από αύριο και μετά.');
    if (lead.client_id || lead.version !== input.version || lead.status !== input.expected_status)
      throw new CityAccessError(
        409,
        'Το lead έχει αλλάξει. Άνοιξέ το ξανά πριν προγραμματίσεις επικοινωνία.',
      );
    // The status trigger retires any previous contact, including on reschedule.
    await db.query(
      "UPDATE city_crm.leads SET status='booked',version=version+1,updated_at=now() WHERE organization_id=$1 AND id=$2",
      [org, id],
    );
    await db.query(
      `INSERT INTO city_crm.lead_followups
    (organization_id,id,lead_id,contact_on,service,company_name,wake_at)
    VALUES ($1,$2,$3,$4::date,$5,$6,greatest(now(),($4::date-1)::timestamp AT TIME ZONE 'Europe/Athens'))`,
      [org, key, id, input.on, service, lead.company_name],
    );
    await db.query(
      `INSERT INTO city_crm.activities(organization_id,lead_id,actor_user_id,kind,outcome,note,idempotency_key)
    VALUES ($1,$2,$3,'status_change','booked',$4,$5)`,
      [org, id, actor, description, key],
    );
    if (date.minus({ days: 1 }).toISODate() === lead.today) await wakeLeadContacts(db, org, id);
  }
  if (note)
    await db.query(
      `INSERT INTO city_crm.activities(organization_id,lead_id,actor_user_id,kind,outcome,note,idempotency_key)
   VALUES ($1,$2,$3,'note','lead_note',$4,$5)`,
      [org, id, actor, note, schedule ? 'contact-note-' + key : key],
    );
  return { scheduled: schedule };
}

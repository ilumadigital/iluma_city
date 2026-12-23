import 'server-only';
import { noteAction, nextCall } from './city-note-actions';
import { address } from './city-message-fields';
import { removeLeadAgenda, type Removal } from './city-agenda-remove';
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
  const { command, emailed } = noteAction(note);
  if (schedule && command) throw new CityAccessError(400, 'Βάλε την εντολή σε ξεχωριστή σημείωση.');
  const callback = command === 'na';
  const jobs: Removal[] = [];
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
    `SELECT l.id,l.company_name,l.phone,l.status,l.version,l.client_id,l.deleted_at,
   coalesce(l.email,(SELECT w.details->>'email' FROM city_crm.website_lead_submissions w WHERE w.organization_id=l.organization_id AND w.lead_id=l.id)) AS email,
   (now() AT TIME ZONE 'Europe/Athens')::date::text AS today
   FROM city_crm.leads l WHERE l.organization_id=$1 AND l.id=$2 FOR UPDATE`,
    [org, id],
  );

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
    return { scheduled: schedule || callback, jobs, command };
  }
  if (!lead || lead.deleted_at) throw new CityAccessError(404, 'Το lead δεν είναι διαθέσιμο.');
  if (
    command &&
    (lead.client_id ||
      lead.status === 'qualified' ||
      (input.version !== undefined && lead.version !== input.version))
  )
    throw new CityAccessError(409, 'Το lead έχει αλλάξει ή είναι ήδη πελάτης. Έλεγξε την καρτέλα.');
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
  if (!schedule && (command || emailed) && !lead.client_id && lead.status !== 'qualified') {
    const block = command === 'bl';
    const inactive = block || command === 'ni';
    if (lead.status === 'lost' && !inactive && command)
      throw new CityAccessError(409, 'Ενεργοποίησε πρώτα το lead.');
    if (block) {
      jobs.push(...(await removeLeadAgenda(db, org, id, input.google === true)));
      for (const dest of [address('sms', lead.phone), address('email', lead.email)]) {
        if (dest)
          await db.query(
            'INSERT INTO city_crm.message_blocks(organization_id,destination,lead_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
            [org, dest, id],
          );
      }
    }
    const status = inactive ? 'lost' : 'retry';
    if (block || ((command || lead.status === 'to_call') && lead.status !== status)) {
      const {
        rows: [after],
      } = await db.query(
        `UPDATE city_crm.leads SET status=$3,version=version+1,updated_at=now()
       ${block ? ',deleted_at=now(),deleted_by=$4' : ''}
       WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING id,status,version,deleted_at,company_name`,
        block ? [org, id, status, actor] : [org, id, status],
      );
      if (block)
        await db.query(
          `INSERT INTO city_crm.lead_changes(organization_id,lead_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key)
       VALUES($1,$2,$3,'delete',$4,$5,$6,$7)`,
          [
            org,
            id,
            actor,
            { version: lead.version, command, google: input.google === true },
            lead,
            after,
            'block-' + key,
          ],
        );
      await db.query(
        `INSERT INTO city_crm.activities(organization_id,lead_id,actor_user_id,kind,outcome,note,idempotency_key)
       VALUES($1,$2,$3,'status_change',$4,$5,$6)`,
        [org, id, actor, status, command ? '--- ' + command : 'Email', 'note-status-' + key],
      );
    }
    if (callback) {
      const when = String(input.when ?? nextCall(lead.today));
      const start = DateTime.fromISO(when, { zone });
      if (
        !start.isValid ||
        start.toFormat("yyyy-MM-dd'T'HH:mm") !== when ||
        start.getPossibleOffsets().length !== 1 ||
        start.toMillis() <= Date.now()
      )
        throw new CityAccessError(400, 'Διάλεξε μελλοντική ημερομηνία και ώρα επανάκλησης.');
      await db.query(
        `INSERT INTO city_crm.lead_followups(organization_id,id,lead_id,contact_on,service,company_name,wake_at,activated_at,callback_at,callback_phone)
       VALUES($1,$2,$3,$4,'Επανάκληση',$5,now(),now(),$6,$7)`,
        [org, key, id, start.toISODate(), lead.company_name, when, lead.phone],
      );
    }
  }
  return { scheduled: schedule || callback, jobs, command };
}

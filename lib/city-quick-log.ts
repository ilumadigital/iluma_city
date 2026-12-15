import 'server-only';
import type { PoolClient } from 'pg';
import { CityAccessError } from './city-tenant';
import { saveWork } from './city-work';
import { financialDate, financialText, financialId } from './city-financial-fields';

export async function quickLog(db: PoolClient, org: string, actor: string, params: URLSearchParams) {
  const day = financialDate(params.get('day'), 'Ημερομηνία');
  const mine = params.get('mine') === '1';
  const source = financialText(params.get('source'), 120, 'Πηγή');
  const offset = params.get('offset') || '0';
  if (!/^\d{1,8}$/.test(offset)) throw new CityAccessError(400, 'Έλεγξε τη σελίδα.');
  const {
    rows: [result],
  } = await db.query(
    `WITH logs AS (
 SELECT a.id,a.lead_id,a.kind,a.outcome,a.note,a.occurred_at,a.version,a.edited_at,l.company_name,l.source,
 p.display_name,w.kind AS work_kind,w.archived AS work_archived,to_char(w.due_at,'YYYY-MM-DD"T"HH24:MI') AS due_at
 FROM city_crm.activities a
 LEFT JOIN city_crm.leads l ON l.organization_id=a.organization_id AND l.id=a.lead_id
 LEFT JOIN city_crm.work_profiles p ON p.organization_id=a.organization_id AND p.user_id=a.actor_user_id
 LEFT JOIN city_crm.work_items w ON w.organization_id=a.organization_id AND w.id=a.id AND w.kind IN ('calendar','callbacks')
 WHERE a.organization_id=$1 AND a.deleted_at IS NULL AND a.kind IN ('call','message','status_change')
 AND ($2::date IS NULL OR (a.occurred_at>=($2::date::timestamp AT TIME ZONE 'Europe/Athens')
 AND a.occurred_at<(($2::date+1)::timestamp AT TIME ZONE 'Europe/Athens')))
 AND ($3::text IS NULL OR a.actor_user_id=$3) AND ($4='' OR l.source=$4)
 ), page AS (SELECT * FROM logs ORDER BY occurred_at DESC,id DESC LIMIT 100 OFFSET $5)
 SELECT (now() AT TIME ZONE 'Europe/Athens')::date::text AS today,
 coalesce((SELECT json_agg(page ORDER BY occurred_at DESC,id DESC) FROM page),'[]') AS activities,
 count(*)::int AS total,count(*) FILTER(WHERE kind='call')::int AS calls,
 count(*) FILTER(WHERE kind='call' AND outcome='Booked')::int AS booked,
 count(*) FILTER(WHERE kind='call' AND outcome='No Answer')::int AS missed,
 count(*) FILTER(WHERE kind='message')::int AS messages,
 count(*) FILTER(WHERE kind='call' AND outcome='No')::int AS declined FROM logs`,
    [org, day, mine ? actor : null, source, Number(offset)],
  );
  const target = params.get('lead');
  const leads = await db.query(
    'SELECT id,company_name,source,status FROM city_crm.leads WHERE organization_id=$1 AND deleted_at IS NULL ORDER BY (id=$2::uuid) DESC,company_name,id LIMIT 500',
    [org, target ? financialId(target) : null],
  );
  const sources = await db.query(
    "SELECT DISTINCT source FROM city_crm.leads WHERE organization_id=$1 AND coalesce(source,'')<>'' ORDER BY source",
    [org],
  );
  return { organization_id: org, ...result, leads: leads.rows, sources: sources.rows.map((r) => r.source) };
}

export async function logContact(
  client: PoolClient,
  organizationId: string,
  userId: string,
  key: string,
  leadId: string,
  outcome: string,
  note: string,
  body: Record<string, unknown>,
) {
  const kind = outcome === 'SMS / Email' ? 'message' : 'call';
  const next =
    outcome === 'Booked' ? 'booked' : outcome === 'No Answer' ? 'retry' : outcome === 'No' ? 'lost' : null;
  const sync = !!next && body.sync === true;
  const due =
    outcome === 'Booked' || outcome === 'No Answer' ? financialText(body.due_at, 16, 'Ημερομηνία') : '';
  const lead = (
    await client.query(
      'SELECT id,company_name,client_id,status FROM city_crm.leads WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE',
      [organizationId, leadId],
    )
  ).rows[0];
  if (!lead) throw new CityAccessError(404, 'Lead not found');
  const inserted = await client.query(
    `INSERT INTO city_crm.activities(organization_id,lead_id,actor_user_id,kind,outcome,note,idempotency_key)
 VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (organization_id,idempotency_key) DO NOTHING
 RETURNING id,lead_id,kind,outcome,note,occurred_at,version,edited_at`,
    [organizationId, leadId, userId, kind, outcome, note || null, key],
  );
  if (inserted.rowCount) {
    const entry = inserted.rows[0];
    if (sync && body.previous !== lead.status)
      throw new CityAccessError(409, 'Η κατάσταση άλλαξε. Ανανέωσε το lead.');
    if (sync && lead.status !== next) {
      await client.query(
        'UPDATE city_crm.leads SET status=$1,updated_at=now() WHERE organization_id=$2 AND id=$3',
        [next, organizationId, leadId],
      );
      await client.query(
        `INSERT INTO city_crm.activities(organization_id,lead_id,actor_user_id,kind,outcome,note,idempotency_key)
   VALUES($1,$2,$3,'status_change',$4,$5,$6)`,
        [
          organizationId,
          leadId,
          userId,
          next,
          'Quick Log · ' + lead.status + ' → ' + next,
          'quick:' + entry.id + ':' + lead.status,
        ],
      );
    }
    if (due) {
      const meeting = outcome === 'Booked';
      await saveWork(client, organizationId, {
        id: entry.id,
        version: 0,
        kind: meeting ? 'calendar' : 'callbacks',
        title: lead.company_name.slice(0, 160),
        stage: meeting ? 'Ραντεβού' : 'Προγραμματισμένη',
        priority: 2,
        lead_id: leadId,
        client_id: lead.client_id,
        due_at: due,
        notes: note,
      });
    }
    return { entry, created: true };
  }
  const existing = await client.query(
    `SELECT a.id,a.lead_id,a.kind,a.outcome,a.note,a.occurred_at,a.version,a.edited_at,
 coalesce(left(h.snapshot->>'due_at',16),'') AS original_date,split_part(s.idempotency_key,':',3) AS transition
 FROM city_crm.activities a
 LEFT JOIN city_crm.work_history h ON h.organization_id=a.organization_id AND h.item_id=a.id AND h.version=1
 LEFT JOIN city_crm.activities s ON s.organization_id=a.organization_id AND s.idempotency_key LIKE ('quick:'||a.id::text||':%') AND s.kind='status_change' AND s.actor_user_id=a.actor_user_id AND s.lead_id=a.lead_id
 WHERE a.organization_id=$1 AND a.idempotency_key=$2 AND a.actor_user_id=$3 AND a.deleted_at IS NULL`,
    [organizationId, key, userId],
  );
  const event = existing.rows[0];
  const transition = sync && body.previous !== next ? body.previous : null;
  if (
    !event ||
    event.lead_id !== leadId ||
    event.kind !== kind ||
    event.outcome !== outcome ||
    (event.note ?? '') !== note ||
    event.original_date !== due ||
    event.transition !== transition
  )
    throw new CityAccessError(409, 'Η καταχώριση διαφέρει από την αρχική.');
  const { original_date, transition: previous, ...entry } = event;
  return { entry, created: false };
}

// Undo is restricted to the author's recent, unchanged entry. Preserve any subsequent work.
export async function undoContact(db: PoolClient, org: string, actor: string, id: string) {
  const conflict = () =>
    new CityAccessError(
      409,
      'Η επικοινωνία ή οι συσχετισμένες εγγραφές άλλαξαν ή πέρασαν 10 λεπτά. Έλεγξε το ιστορικό.',
    );
  const {
    rows: [event],
  } = await db.query(
    `SELECT a.* FROM city_crm.activities a
 WHERE a.organization_id=$1 AND a.id=$2 AND a.actor_user_id=$3 AND a.version=1
 AND a.deleted_at IS NULL AND a.kind IN ('call','message') AND a.outcome IN ('Booked','SMS / Email','No','No Answer')
 AND a.occurred_at BETWEEN now()-interval '10 minutes' AND now() FOR UPDATE`,
    [org, id, actor],
  );
  if (!event) throw conflict();
  const {
    rows: [lead],
  } = await db.query(
    `SELECT l.id,l.status FROM city_crm.leads l WHERE l.organization_id=$1 AND l.id=$2
 AND l.deleted_at IS NULL FOR UPDATE`,
    [org, event.lead_id],
  );
  if (!lead) throw conflict();
  const {
    rows: [state],
  } = await db.query(
    `SELECT s.outcome,split_part(s.idempotency_key,':',3) AS previous,l.updated_at<=a.occurred_at AS unchanged,
 NOT EXISTS(SELECT 1 FROM city_crm.activities later WHERE later.organization_id=a.organization_id
 AND later.lead_id=a.lead_id AND later.occurred_at>a.occurred_at AND later.deleted_at IS NULL) AS latest
 FROM city_crm.activities a JOIN city_crm.leads l ON l.organization_id=a.organization_id AND l.id=a.lead_id
 LEFT JOIN city_crm.activities s ON s.organization_id=a.organization_id AND s.idempotency_key LIKE ('quick:'||a.id::text||':%') AND s.kind='status_change' AND s.actor_user_id=a.actor_user_id AND s.lead_id=a.lead_id
 WHERE a.organization_id=$1 AND a.id=$2`,
    [org, id],
  );
  if (!state.latest || !state.unchanged) throw conflict();
  // Only archive an item whose original history was written in the same transaction.
  const {
    rows: [work],
  } = await db.query(
    `SELECT w.*,to_char(w.due_at,'YYYY-MM-DD"T"HH24:MI') AS due_at,
 (h.actor=a.actor_user_id AND h.xmin=a.xmin) AS original
 FROM city_crm.work_items w JOIN city_crm.activities a ON a.organization_id=w.organization_id AND a.id=w.id
 LEFT JOIN city_crm.work_history h ON h.organization_id=w.organization_id AND h.item_id=w.id AND h.version=1
 WHERE w.organization_id=$1 AND w.id=$2 FOR UPDATE OF w`,
    [org, id],
  );
  if (work) {
    if (
      !work.original ||
      work.archived ||
      work.version !== 1 ||
      work.lead_id !== lead.id ||
      !['calendar', 'callbacks'].includes(work.kind)
    )
      throw conflict();
    await saveWork(db, org, { ...work, archived: true });
  }
  if (state.outcome) {
    const previous = state.previous;
    if (
      !['to_call', 'retry', 'qualified', 'booked', 'lost'].includes(previous) ||
      state.outcome !== lead.status
    )
      throw conflict();
    await db.query(
      'UPDATE city_crm.leads SET status=$1,updated_at=now() WHERE organization_id=$2 AND id=$3',
      [previous, org, lead.id],
    );
    await db.query(
      `INSERT INTO city_crm.activities(organization_id,lead_id,actor_user_id,kind,outcome,note,idempotency_key)
  VALUES($1,$2,$3,'status_change',$4,$5,$6)`,
      [org, lead.id, actor, previous, 'Αναίρεση Quick Log · ' + lead.status + ' → ' + previous, 'undo:' + id],
    );
  }
  await db.query(
    `WITH changed AS (
 UPDATE city_crm.activities SET deleted_by=$3,deleted_at=now(),version=version+1
 WHERE organization_id=$1 AND id=$2 RETURNING *)
 INSERT INTO city_crm.activity_changes(organization_id,activity_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key)
 SELECT $1,id,$3,'delete','{"undo":true}'::jsonb,$4::jsonb,to_jsonb(c),$5 FROM changed c`,
    [org, id, actor, JSON.stringify(event), 'undo:' + id],
  );
  return { ok: true };
}

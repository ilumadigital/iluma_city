import 'server-only';
import { projectLines } from './city-project-money';
import type { PoolClient } from 'pg';
import { linkedEvent } from './city-lead-meetings';
import { randomUUID } from 'node:crypto';
import { stages, meetingStage, type ProjectLine, type WorkItem } from './city-work-fields';
import { financialText, financialId, financialDate, financialVersion } from './city-financial-fields';
import { CityAccessError } from './city-tenant';

export async function listWork(
  db: PoolClient,
  org: string,
  actor: string,
  role: string,
  mode: string,
  archive: boolean,
) {
  const profiles = (
    await db.query(
      'SELECT user_id,display_name FROM city_crm.work_profiles WHERE organization_id=$1 ORDER BY display_name',
      [org],
    )
  ).rows;
  const {
    rows: [stats],
  } = await db.query(
    `SELECT (now() AT TIME ZONE 'Europe/Athens')::date::text AS today,
  (SELECT count(*)::int FROM city_crm.activities WHERE organization_id=$1 AND actor_user_id=$2 AND kind='call'
  AND deleted_at IS NULL AND (occurred_at AT TIME ZONE 'Europe/Athens')::date=(now() AT TIME ZONE 'Europe/Athens')::date) calls,
  coalesce((SELECT call_target FROM city_crm.work_profiles WHERE organization_id=$1 AND user_id=$2),0) AS target`,
    [org, actor],
  );
  const { rows: items } = await db.query<WorkItem & { original: string; calendar_attempt: string | null }>(
    `SELECT w.*, h.snapshot->>'calendar_attempt' AS calendar_attempt,
    CASE WHEN w.kind='calendar' AND (w.lead_id IS NOT NULL OR w.client_id IS NOT NULL) THEN
      coalesce(left(h.snapshot->>'due_at',16),to_char(w.due_at,'YYYY-MM-DD"T"HH24:MI')) END AS original,EXISTS(SELECT 1 FROM city_crm.project_agreements j JOIN city_crm.proposals p ON p.organization_id=j.organization_id AND p.agreement_id=j.agreement_id WHERE j.organization_id=w.organization_id AND j.card_id=w.id AND j.released_at IS NULL AND p.state='accepted') AS accepted,to_char(w.due_at,'YYYY-MM-DD"T"HH24:MI') AS due_at,
  c.name AS client_name,l.company_name,l.phone,mc.card_id,b.title AS card_title,b.archived AS card_archived,b.stage AS card_stage
  FROM city_crm.work_items w
  LEFT JOIN city_crm.work_history h ON w.kind='calendar' AND h.organization_id=w.organization_id AND h.item_id=w.id AND h.version=1
  LEFT JOIN city_crm.meeting_cards mc ON mc.organization_id=w.organization_id AND mc.meeting_id=w.id
  LEFT JOIN city_crm.work_items b ON b.organization_id=w.organization_id AND b.id=mc.card_id
  LEFT JOIN city_crm.clients c ON c.organization_id=w.organization_id AND c.id=w.client_id AND c.deleted_at IS NULL
  LEFT JOIN city_crm.leads l ON l.organization_id=w.organization_id AND l.id=w.lead_id AND l.deleted_at IS NULL
  WHERE w.organization_id=$1 AND w.archived=$3 AND (w.kind=$2 OR
    ($2='home' AND w.kind IN ('calendar','to-do') AND
     (w.due_at::date<=(now() AT TIME ZONE 'Europe/Athens')::date OR w.priority=1))
    OR ($2='calendar' AND w.kind IN ('to-do') AND w.due_at IS NOT NULL))
  ORDER BY w.lane_position NULLS LAST,w.due_at NULLS LAST,w.priority,w.changed_at DESC,w.id`,
    [org, mode, archive],
  );
  if (mode === 'board' && ['owner', 'admin', 'finance'].includes(role)) {
    const grouped = new Map<string, ProjectLine[]>();
    for (const item of items) {
      item.money = [];
      grouped.set(item.id, item.money);
    }
    for (const line of await projectLines(db, org, [...grouped.keys()]))
      grouped.get(line.card_id)?.push(line);
  }
  return { items:items.map(({original,calendar_attempt,...item})=>({
    ...item, calendarLinked: !!(original && linkedEvent(org,{
      ...item, calendar_attempt, original, due:item.due_at??''
    }))
  })), profiles, ...stats, actor, canRemoveCalendar:['owner','admin','sales'].includes(role), editable: role !== 'viewer' };
}

export async function deleteTodo(db: PoolClient, org: string, raw: Record<string, unknown>) {
  const id = financialId(raw.id);
  const version = financialVersion(raw.version);
  const reason = financialText(raw.reason, 500, 'Αιτιολογία', true);
  // Serialize with edits and moves. Bump the version before hiding the item
  // so an already running change cannot restore it from an old snapshot.
  const result = await db.query(
    `UPDATE city_crm.work_items SET archived=true,version=version+1,changed_at=clock_timestamp()
     WHERE organization_id=$1 AND id=$2 AND kind='to-do' AND version=$3`,
    [org,id,version],
  );
  if (!result.rowCount) {
    const prior = await db.query('SELECT 1 FROM city_crm.todo_deletions WHERE organization_id=$1 AND target=$2',[org,id]);
    if (prior.rowCount) return {deleted:true};
    throw new CityAccessError(409,'Η εργασία άλλαξε ή δεν είναι διαθέσιμη. Έλεγξε ξανά τη λίστα.');
  }
  await db.query(
    'INSERT INTO city_crm.todo_deletions(organization_id,target,reason) VALUES ($1,$2,$3)',
    [org,id,reason],
  );
  return {deleted:true};
}

export async function saveWork(db: PoolClient, org: string, raw: Record<string, unknown>, calendarAttempt = 0) {
  const id = financialId(raw.id);
  if (
    typeof raw.kind !== 'string' ||
    !Object.hasOwn(stages, raw.kind) ||
    typeof raw.stage !== 'string' ||
    !stages[raw.kind].includes(raw.stage)
  )
    throw new CityAccessError(400, 'Έλεγξε το στάδιο.');
  const priority = Number(raw.priority);
  if (
    ![1, 2, 3].includes(priority) ||
    typeof raw.version !== 'number' ||
    !Number.isSafeInteger(raw.version) ||
    raw.version < 0
  )
    throw new CityAccessError(400, 'Έλεγξε την προτεραιότητα ή την έκδοση.');
  const date = financialText(raw.due_at, 16, 'Ημερομηνία', raw.kind==='calendar');
  if (date) {
    if (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/.test(date))
      throw new CityAccessError(400, 'Έλεγξε την ώρα.');
    financialDate(date.slice(0, 10), 'Προθεσμία', true);
  }
  const lead = raw.lead_id ? financialId(raw.lead_id) : null;
  const client = raw.client_id ? financialId(raw.client_id) : null;
  const assignee = financialText(raw.assignee, 200, 'Ανάθεση') || null;
  if (
    lead &&
    !(
      await db.query(
        'SELECT 1 FROM city_crm.leads WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL',
        [org, lead],
      )
    ).rowCount
  )
    throw new CityAccessError(400, 'Μη διαθέσιμο lead.');
  if (
    client &&
    !(
      await db.query(
        'SELECT 1 FROM city_crm.clients WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL',
        [org, client],
      )
    ).rowCount
  )
    throw new CityAccessError(400, 'Μη διαθέσιμος πελάτης.');
  const values = [
    org,
    id,
    raw.kind,
    financialText(raw.title, 160, 'Τίτλος', true),
    financialText(raw.notes, 3000, 'Σημειώσεις'),
    financialText(raw.category, 80, 'Κατηγορία'),
    raw.stage,
    priority,
    date || null,
    lead,
    client,
    assignee,
  ];
  const result =
    raw.version === 0
      ? await db.query(
          `INSERT INTO city_crm.work_items
  (organization_id,id,kind,title,notes,category,stage,priority,due_at,lead_id,client_id,assignee)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING RETURNING version`,
          values,
        )
      : await db.query(
          `UPDATE city_crm.work_items SET title=$4,notes=$5,category=$6,lane_position=CASE WHEN stage=$7 AND archived=$13 THEN lane_position END,stage=$7,priority=$8,due_at=$9,
  lead_id=$10,client_id=$11,assignee=$12,archived=$13,version=version+1,changed_at=clock_timestamp()
  WHERE organization_id=$1 AND id=$2 AND kind=$3 AND version=$14 RETURNING version`,
          [...values, raw.archived === true, raw.version],
        );
  if (!result.rowCount)
    throw new CityAccessError(409, 'Η εγγραφή έχει αλλάξει. Κάνε ανανέωση πριν συνεχίσεις.');
  await db.query(
    `INSERT INTO city_crm.work_history(organization_id,item_id,version,snapshot)
 SELECT organization_id,id,version,to_jsonb(w) ||
    CASE WHEN version=1 AND kind='calendar' AND $3::int>0 THEN jsonb_build_object('calendar_attempt',$3::int)
    ELSE '{}'::jsonb END
 FROM city_crm.work_items w WHERE organization_id=$1 AND id=$2`,
    [org, id, calendarAttempt],
  );
  return { id, version: result.rows[0].version };
}

// Compare every visible version under lock before replacing the order of a full lane.
export async function orderWork(db: PoolClient, org: string, raw: Record<string, unknown>) {
  const { kind, stage, order } = raw;
  if (
    typeof kind !== 'string' ||
    !['board', 'ideas', 'to-do'].includes(kind) ||
    typeof stage !== 'string' ||
    !stages[kind].includes(stage) ||
    !Array.isArray(order) ||
    !order.length ||
    order.length > 1500
  )
    throw new CityAccessError(400, 'Έλεγξε τη στήλη και τη σειρά των καρτών.');
  const ids = order.map((entry) => financialId(entry?.id));
  const versions = new Map(order.map((entry, i) => [ids[i], entry.version]));
  const locked = await db.query(
    'SELECT id,version FROM city_crm.work_items WHERE organization_id=$1 AND kind=$2 AND stage=$3 AND NOT archived ORDER BY id FOR UPDATE',
    [org, kind, stage],
  );
  if (
    versions.size !== ids.length ||
    locked.rows.length !== ids.length ||
    locked.rows.some((row) => versions.get(row.id) !== row.version)
  )
    throw new CityAccessError(409, 'Η στήλη άλλαξε. Ανανέωσε τη λίστα και δοκίμασε ξανά.');
  await db.query(
    `WITH updated AS (
 UPDATE city_crm.work_items w SET lane_position=x.pos::int,version=version+1,changed_at=clock_timestamp()
 FROM unnest($2::uuid[]) WITH ORDINALITY AS x(id,pos)
 WHERE w.organization_id=$1 AND w.id=x.id AND w.lane_position IS DISTINCT FROM x.pos RETURNING w.*)
 INSERT INTO city_crm.work_history(organization_id,item_id,version,snapshot)
 SELECT organization_id,id,version,to_jsonb(u) FROM updated u`,
    [org, ids],
  );
  return { ok: true };
}

export async function meetingCard(db: PoolClient, org: string, raw: Record<string, unknown>) {
  const id = financialId(raw.id);
  const meeting = (
    await db.query(
      `SELECT * FROM city_crm.work_items WHERE organization_id=$1 AND id=$2
  AND kind='calendar' AND NOT archived FOR UPDATE`,
      [org, id],
    )
  ).rows[0];
  const stage = meetingStage(meeting?.stage);
  if (!meeting || meeting.version !== raw.version || !stage)
    throw new CityAccessError(409, 'Έλεγξε το αποτέλεσμα του ραντεβού και ανανέωσε τη λίστα.');
  const previous = await db.query(
    'SELECT card_id FROM city_crm.meeting_cards WHERE organization_id=$1 AND meeting_id=$2',
    [org, id],
  );
  if (previous.rowCount) return { id: previous.rows[0].card_id };
  const card = await saveWork(db, org, {
    ...meeting,
    id: randomUUID(),
    kind: 'board',
    stage,
    version: 0,
    due_at: null,
  });
  await db.query('INSERT INTO city_crm.meeting_cards(organization_id,meeting_id,card_id) VALUES($1,$2,$3)', [
    org,
    id,
    card.id,
  ]);
  return card;
}

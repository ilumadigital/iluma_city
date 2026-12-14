import 'server-only';
import type {PoolClient} from 'pg';
import {stages,type WorkItem} from './city-work-fields';
import {financialText,financialId,financialDate} from './city-financial-fields';
import {CityAccessError} from './city-tenant';

export async function listWork(db:PoolClient,org:string,actor:string,role:string,mode:string,archive:boolean){
 const profiles=(await db.query('SELECT user_id,display_name FROM city_crm.work_profiles WHERE organization_id=$1 ORDER BY display_name',[org])).rows;
 const {rows:[stats]}=await db.query(`SELECT (now() AT TIME ZONE 'Europe/Athens')::date::text AS today,
  (SELECT count(*)::int FROM city_crm.activities WHERE organization_id=$1 AND actor_user_id=$2 AND kind='call'
  AND deleted_at IS NULL AND (occurred_at AT TIME ZONE 'Europe/Athens')::date=(now() AT TIME ZONE 'Europe/Athens')::date) calls,
  coalesce((SELECT call_target FROM city_crm.work_profiles WHERE organization_id=$1 AND user_id=$2),0) AS target`,[org,actor]);
 const {rows:items}=await db.query<WorkItem>(`SELECT w.*,to_char(w.due_at,'YYYY-MM-DD"T"HH24:MI') AS due_at,
  c.name AS client_name,l.company_name,l.phone
  FROM city_crm.work_items w
  LEFT JOIN city_crm.clients c ON c.organization_id=w.organization_id AND c.id=w.client_id AND c.deleted_at IS NULL
  LEFT JOIN city_crm.leads l ON l.organization_id=w.organization_id AND l.id=w.lead_id AND l.deleted_at IS NULL
  WHERE w.organization_id=$1 AND w.archived=$3 AND (w.kind=$2 OR
    ($2='home' AND w.kind IN ('calendar','callbacks','to-do') AND
     (w.due_at::date<=(now() AT TIME ZONE 'Europe/Athens')::date OR w.priority=1))
    OR ($2='calendar' AND w.kind IN ('callbacks','to-do') AND w.due_at IS NOT NULL))
  ORDER BY w.due_at NULLS LAST,w.priority,w.changed_at DESC,w.id`,[org,mode,archive]);
 return {items,profiles,...stats,actor,editable:role!=='viewer'};
}

export async function saveWork(db:PoolClient,org:string,raw:Record<string,unknown>){
 const id=financialId(raw.id);
 if(typeof raw.kind!=='string'||!Object.hasOwn(stages,raw.kind)||typeof raw.stage!=='string'||!stages[raw.kind].includes(raw.stage))
  throw new CityAccessError(400,'Έλεγξε το στάδιο.');
 const priority=Number(raw.priority);
 if(![1,2,3].includes(priority)||typeof raw.version!=='number'||!Number.isSafeInteger(raw.version)||raw.version<0)
  throw new CityAccessError(400,'Έλεγξε την προτεραιότητα ή την έκδοση.');
 const date=financialText(raw.due_at,16,'Ημερομηνία',['calendar','callbacks'].includes(raw.kind));
 if(date){
  if(!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/.test(date))throw new CityAccessError(400,'Έλεγξε την ώρα.');
  financialDate(date.slice(0,10),'Προθεσμία',true);
 }
 const lead=raw.lead_id?financialId(raw.lead_id):null;
 const client=raw.client_id?financialId(raw.client_id):null;
 const assignee=financialText(raw.assignee,200,'Ανάθεση')||null;
 if(lead&&!(await db.query('SELECT 1 FROM city_crm.leads WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL',[org,lead])).rowCount)
  throw new CityAccessError(400,'Μη διαθέσιμο lead.');
 if(client&&!(await db.query('SELECT 1 FROM city_crm.clients WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL',[org,client])).rowCount)
  throw new CityAccessError(400,'Μη διαθέσιμος πελάτης.');
 const values=[org,id,raw.kind,financialText(raw.title,160,'Τίτλος',true),financialText(raw.notes,3000,'Σημειώσεις'),
   financialText(raw.category,80,'Κατηγορία'),raw.stage,priority,date||null,lead,client,assignee];
 const result=raw.version===0?await db.query(`INSERT INTO city_crm.work_items
  (organization_id,id,kind,title,notes,category,stage,priority,due_at,lead_id,client_id,assignee)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING RETURNING version`,values):
  await db.query(`UPDATE city_crm.work_items SET title=$4,notes=$5,category=$6,stage=$7,priority=$8,due_at=$9,
  lead_id=$10,client_id=$11,assignee=$12,archived=$13,version=version+1,changed_at=clock_timestamp()
  WHERE organization_id=$1 AND id=$2 AND kind=$3 AND version=$14 RETURNING version`,[...values,raw.archived===true,raw.version]);
 if(!result.rowCount)throw new CityAccessError(409,'Η εγγραφή έχει αλλάξει. Κάνε ανανέωση πριν συνεχίσεις.');
 await db.query(`INSERT INTO city_crm.work_history(organization_id,item_id,version,snapshot)
 SELECT organization_id,id,version,to_jsonb(w) FROM city_crm.work_items w WHERE organization_id=$1 AND id=$2`,[org,id]);
 return {id,version:result.rows[0].version};
}

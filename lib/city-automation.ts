import 'server-only';
import type {PoolClient} from 'pg';
import {CityAccessError} from './city-tenant';
import {financialId} from './city-financial-fields';

export async function controlState(db:PoolClient,org:string,tick=false){
 if(tick) await db.query(`INSERT INTO city_crm.worker_ticks(organization_id) VALUES ($1)
 ON CONFLICT(organization_id) DO UPDATE SET last_tick=clock_timestamp()`,[org]);
 const {rows:[state]}=await db.query<{paused:boolean;version:string;last_tick:string|null}>(`
 SELECT COALESCE(a.event='pause',false) paused,COALESCE(a.id,0)::text AS version,
 (SELECT last_tick FROM city_crm.worker_ticks WHERE organization_id=$1) AS last_tick
 FROM (VALUES(1)) dummy(n) LEFT JOIN LATERAL (
 SELECT event,id FROM city_crm.automation_events WHERE organization_id=$1 AND job_id IS NULL ORDER BY id DESC LIMIT 1
 ) a ON true`,[org]);
 return state;
}

// Reuse the same envelope and idempotency key. A timeout is never evidence of rejection.
export const safeRetry=`q.finished_as='failed' AND q.sent_at IS NULL AND q.provider_id IS NULL
 AND q.claim_id IS NULL AND q.lease_until IS NULL AND q.attempts<7
 AND q.first_attempt_at>now()-interval '19 hours'
 AND q.last_error IN ('provider_http_400','provider_http_401','provider_http_403','provider_http_422')`;

export async function controlAutomation(db:PoolClient,org:string,role:string,input:Record<string,unknown>){
 if(!['owner','admin'].includes(role))throw new CityAccessError(403,'Απαιτείται διαχειριστής.');
 const action=input.action;
 let id=null;
 if(action==='retry'){
  id=financialId(input.id);
  if(!Number.isInteger(input.attempts))throw new CityAccessError(400,'Έλεγξε την προσπάθεια.');
  const result=await db.query(`UPDATE city_crm.financial_email_queue q
   SET finished_as=NULL,next_attempt_at=now(),last_error=NULL
   WHERE q.organization_id=$1 AND q.id=$2 AND q.attempts=$3 AND ${safeRetry}`,[org,id,input.attempts]);
  if(!result.rowCount)throw new CityAccessError(409,'Δεν επιτρέπεται επανάληψη. Έλεγξε το ιστορικό του παρόχου.');
 }else{
  if(action!=='pause'&&action!=='resume')throw new CityAccessError(400,'Μη έγκυρη ενέργεια.');
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':automation']);
  const state=await controlState(db,org);
  if(state.version!==input.version||state.paused===(action==='pause'))throw new CityAccessError(409,'Άλλαξε η κατάσταση. Κάνε ανανέωση.');
 }
 await db.query('INSERT INTO city_crm.automation_events(organization_id,job_id,event) VALUES($1,$2,$3)',[org,id,action]);
}

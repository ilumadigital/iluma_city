import 'server-only';
import type {PoolClient} from 'pg';
import {lockPaymentChoice} from './city-payment-links';
import {financialText,financialId} from './city-financial-fields';
import {CityAccessError} from './city-tenant';

export async function collectionHold(db:PoolClient,org:string,user:string,raw:Record<string,unknown>){
 const id=financialId(raw.id);
 const row=(await db.query(`SELECT r.client_id,q.id FROM city_crm.financial_receivables r
 JOIN city_crm.financial_payment_requests q ON q.organization_id=r.organization_id AND q.receivable_id=r.id
 WHERE r.organization_id=$1 AND r.id=$2`,[org,id])).rows[0];
 if(!row)throw new CityAccessError(404,'Δεν βρέθηκε ενεργό αίτημα.');
 await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':financial:client:'+row.client_id]);
 const choice=await lockPaymentChoice(db,org,row.id);
 if(choice.bank||choice.card)throw new CityAccessError(409,'Υπάρχει πληρωμή σε εξέλιξη.');
 if(raw.kind==='restore'){
  const restored=await db.query(`UPDATE city_crm.collection_holds SET restored_at=now(),restored_by=$4
  WHERE organization_id=$1 AND request_id=$2 AND id=$3 AND restored_at IS NULL`,[org,row.id,financialId(raw.hold),user]);
  if(!restored.rowCount)throw new CityAccessError(409,'Η κατάσταση άλλαξε. Κάνε ανανέωση.');
  return;
 }
 if(raw.kind!=='hold')throw new CityAccessError(400,'Έλεγξε την ενέργεια.');
 const reason=financialText(raw.reason,500,'Αιτιολογία',true);
 const {rows:[current]}=await db.query(`SELECT (r.amount_cents-COALESCE((SELECT sum(x.amount_cents)
 FROM city_crm.financial_allocations x WHERE x.organization_id=$1 AND x.receivable_id=r.id AND NOT EXISTS(
 SELECT 1 FROM city_crm.financial_payments p WHERE p.organization_id=$1 AND p.reversed_payment_id=x.payment_id)),0))::text AS balance,
 (SELECT count(*)::int FROM city_crm.collection_holds h WHERE h.organization_id=$1 AND h.request_id=$3) AS version
 FROM city_crm.financial_receivables r WHERE r.organization_id=$1 AND r.id=$2`,[org,id,row.id]);
 if(current.balance!==raw.balance||current.version!==raw.version||BigInt(current.balance)<=BigInt(0))
  throw new CityAccessError(409,'Το υπόλοιπο ή η κατάσταση άλλαξε. Κάνε ανανέωση.');
 const inserted=await db.query(`INSERT INTO city_crm.collection_holds(organization_id,request_id,reason,balance)
 VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,[org,row.id,reason,current.balance]);
 if(!inserted.rowCount)throw new CityAccessError(409,'Η οφειλή είναι ήδη σε αναστολή.');
 await db.query('UPDATE city_crm.financial_public_links SET revoked_at=now() WHERE organization_id=$1 AND request_id=$2',[org,row.id]);
 const {rows}=await db.query(`SELECT q.id,q.lease_until>now() AS sending FROM city_crm.financial_email_queue q
 JOIN city_crm.financial_documents d ON d.organization_id=q.organization_id AND d.id=q.document_id
 WHERE q.organization_id=$1 AND d.request_id=$2 AND q.finished_as IS NULL FOR UPDATE OF q`,[org,row.id]);
 if(rows.some(r=>r.sending))throw new CityAccessError(409,'Υπάρχει αποστολή σε εξέλιξη.');
 if(rows.length)await db.query("UPDATE city_crm.financial_email_queue SET finished_as='suppressed',last_error='collection_hold' WHERE organization_id=$1 AND id=ANY($2::uuid[])",[org,rows.map(r=>r.id)]);
}

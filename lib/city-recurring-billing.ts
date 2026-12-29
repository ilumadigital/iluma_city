import { cityDate } from './city-dates.ts';
import {readDocumentSettings} from './city-financial-documents';
import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { applyFinancialAction } from './city-financial-db';
import { financialAction } from './city-financial-actions';
import { centsInput, financialDate, financialId, financialVersion, type FinancialCurrency } from './city-financial-fields';
import { advanceBillingDate, subscriptionInput, type SubscriptionInput } from './city-recurring-fields';
import { CityAccessError } from './city-tenant';

type Subscription = {
  id:string;client_id:string;client_name:string;kind:SubscriptionInput['kind'];state:'active'|'paused'|'cancelled';
  title:string;category:string;provider:string;domain:string;description:string;notes:string;
  total_cents:string;vat_cents:string;cost_cents:string|null;currency:FinancialCurrency;recipient_email:string|null;
  starts_on:string;expires_on:string|null;next_due_on:string;billing_months:number;billing_day:number;
  reminder_days:number[];version:number;last_due_on:string|null;last_paid_cents:string|null;
  last_agreement_id:string|null;last_document_id:string|null;last_renewed_at:string|null;creation_hash:string;
};

const fields = `
  SELECT s.id,s.client_id,c.name AS client_name,s.title,s.kind,s.category,s.provider,s.domain,s.description,s.notes,
    s.currency,s.total_cents::text,s.vat_cents::text,s.cost_cents::text,s.recipient_email,
    s.starts_on::text,s.expires_on::text,s.next_due_on::text,s.billing_months,s.billing_day,s.reminder_days,s.state,s.version,
    latest.due_on::text AS last_due_on,latest.agreement_id AS last_agreement_id,
    latest.renewed_at::text AS last_renewed_at,latest.paid_cents AS last_paid_cents,latest.document_id AS last_document_id
  FROM city_crm.financial_subscriptions s
  JOIN city_crm.clients c ON c.organization_id=s.organization_id AND c.id=s.client_id
  LEFT JOIN LATERAL (
    SELECT y.due_on,y.renewed_at,y.agreement_id,doc.id AS document_id,
      COALESCE((SELECT sum(a.amount_cents) FROM city_crm.financial_allocations a
        WHERE a.organization_id=r.organization_id AND a.receivable_id=r.id AND NOT EXISTS (
          SELECT 1 FROM city_crm.financial_payments x WHERE x.organization_id=a.organization_id AND x.reversed_payment_id=a.payment_id
        )),0)::text AS paid_cents
    FROM city_crm.financial_billing_cycles y
    JOIN city_crm.financial_receivables r ON r.organization_id=y.organization_id AND r.agreement_id=y.agreement_id AND r.ordinal=1
    JOIN city_crm.financial_payment_requests q ON q.organization_id=r.organization_id AND q.receivable_id=r.id
    JOIN city_crm.financial_documents doc ON doc.organization_id=q.organization_id AND doc.request_id=q.id
    WHERE y.organization_id=s.organization_id AND y.subscription_id=s.id
    ORDER BY y.due_on DESC LIMIT 1
  ) latest ON true
  WHERE s.organization_id=$1
`;

export async function listSubscriptions(db:PoolClient,org:string,mode:string,offset:number,clientId:string|null=null,filter='all') {
  const {rows}=await db.query<Subscription>(fields+`
    AND (CASE WHEN $2='renewals' THEN s.kind IN ('domain','hosting') ELSE s.kind='recurring' END)
    AND ($4::uuid IS NULL OR s.client_id=$4)
    AND ($5='all' OR $5='lost' AND s.state='cancelled' OR $5='paused' AND s.state='paused'
      OR $5='late' AND s.state='active' AND s.expires_on<(now() AT TIME ZONE 'Europe/Athens')::date
      OR $5='soon' AND s.state='active' AND s.expires_on BETWEEN (now() AT TIME ZONE 'Europe/Athens')::date AND (now() AT TIME ZONE 'Europe/Athens')::date+30
      OR $5='renewed' AND latest.renewed_at IS NOT NULL AND s.state='active')
    ORDER BY (s.state='active') DESC,s.next_due_on,s.id LIMIT 31 OFFSET $3
  `,[org,mode,offset,clientId,filter]);
  const {configuration}=await readDocumentSettings(db,org);
  return {subscriptions:rows.slice(0,30),more:rows.length>30,
    schedule:mode==='renewals'?configuration.renewalSchedule:configuration.monthlySchedule,
    reminderTime:configuration.reminderTime};
}

async function subscription(db:PoolClient,org:string,id:string) {
  const {rows:[data]}=await db.query<Subscription>(fields+' AND s.id=$2',[org,id]);
  if (!data) throw new CityAccessError(404,'Η υπηρεσία δεν βρέθηκε.');
  return data;
}

async function updateAudit(db:PoolClient,org:string,user:string,clientId:string,action:string,before:unknown,after:unknown) {
  await db.query(`
    INSERT INTO city_crm.financial_changes
      (organization_id,actor_user_id,idempotency_key,client_id,action,request_hash,before_state,after_state)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
  `,[org,user,randomUUID(),clientId,action,createHash('sha256').update(JSON.stringify(after)).digest('hex'),
    JSON.stringify(before),JSON.stringify(after)]);
}

export async function writeSubscription(db:PoolClient,org:string,user:string,raw:Record<string,unknown>) {
  const id=financialId(raw.id);
  if (raw.action==='create') {
    const input=subscriptionInput(raw);
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':subscription:'+id]);
    const hash=createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const {rows:[old]}=await db.query<{creation_hash:string}>(
      'SELECT creation_hash FROM city_crm.financial_subscriptions WHERE organization_id=$1 AND id=$2',[org,id]);
    if (old) {
      if (hash!==old.creation_hash) throw new CityAccessError(409,'Η υπηρεσία έχει ήδη καταχωριστεί.');
      return {id};
    }
    const {rows:[valid]}=await db.query<{exists:boolean;not_past:boolean}>(`
      SELECT EXISTS(SELECT 1 FROM city_crm.clients WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL),
        $3::date>=(now() AT TIME ZONE 'Europe/Athens')::date AS not_past
    `,[org,input.clientId,input.nextDueOn]);
    if (!valid.exists||!valid.not_past) throw new CityAccessError(409,'Επίλεξε ενεργό πελάτη και επόμενη πληρωμή από σήμερα.');
    await db.query(`
      INSERT INTO city_crm.financial_subscriptions (organization_id,client_id,id,kind,title,category,provider,domain,
        description,notes,recipient_email,currency,total_cents,vat_cents,cost_cents,starts_on,expires_on,next_due_on,
        billing_months,billing_day,reminder_days,pause_pending,creation_hash)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
    `,[org,input.clientId,id,input.kind,input.title,input.category,input.provider,input.domain,input.description,input.notes,
      input.recipientEmail,input.currency,input.totalCents,input.vatCents,input.costCents,input.startsOn,input.expiresOn,input.nextDueOn,
      input.billingMonths,input.billingDay,input.reminderDays,input.pausePending,hash]);
    await updateAudit(db,org,user,input.clientId,'subscription_created',{},input);
    return {id};
  }

  const original=await subscription(db,org,id);
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':financial:client:'+original.client_id]);
  const current=await subscription(db,org,id);
  if (current.version!==financialVersion(raw.version)) throw new CityAccessError(409,'Η υπηρεσία άλλαξε. Ανανέωσε τη σελίδα.');
  if(raw.action==='restore'){
    if(current.state!=='cancelled')throw new CityAccessError(409,'Η υπηρεσία δεν είναι ακυρωμένη.');
    await db.query("UPDATE city_crm.financial_subscriptions SET state='paused',version=version+1 WHERE organization_id=$1 AND id=$2",[org,id]);
    await updateAudit(db,org,user,current.client_id,'subscription_restored',current,{id,state:'paused'});
    return {id};
  }
  if (raw.action==='state') {
    const state=raw.state;
    if (state!=='active'&&state!=='paused'&&state!=='cancelled') throw new CityAccessError(400,'Μη έγκυρη κατάσταση.');
    if (current.state==='cancelled') throw new CityAccessError(409,'Η υπηρεσία έχει ήδη ακυρωθεί.');
    await db.query('UPDATE city_crm.financial_subscriptions SET state=$3,version=version+1 WHERE organization_id=$1 AND id=$2',[org,id,state]);
    await updateAudit(db,org,user,current.client_id,'subscription_state',current,{id,state});
    return {id};
  }
  if (raw.action!=='renew'||current.kind==='recurring'||current.state!=='active'||!current.last_due_on||
      current.last_renewed_at||current.next_due_on!==current.last_due_on||BigInt(current.last_paid_cents??'0')<BigInt(current.total_cents))
    throw new CityAccessError(409,'Η υπηρεσία δεν βρίσκεται σε κατάσταση εξοφλημένης ανανέωσης.');
  const expires=financialDate(raw.expiresOn,'Νέα λήξη',true)!;
  const due=financialDate(raw.nextDueOn,'Επόμενη πληρωμή')??expires;
  if (expires<=(current.expires_on??current.last_due_on)||due<=current.last_due_on||due>expires)
    throw new CityAccessError(400,'Έλεγξε τη νέα λήξη και την επόμενη ημερομηνία πληρωμής.');
  await db.query(`
    UPDATE city_crm.financial_billing_cycles SET renewed_at=now(),renewed_by=$4,renewed_until=$5
    WHERE organization_id=$1 AND subscription_id=$2 AND due_on=$3
  `,[org,id,current.last_due_on,user,expires]);
  await db.query(`
    UPDATE city_crm.financial_subscriptions SET expires_on=$3,next_due_on=$4,billing_day=$5,version=version+1 WHERE organization_id=$1 AND id=$2
  `,[org,id,expires,due,Number(due.slice(-2))]);
  await updateAudit(db,org,user,current.client_id,'subscription_renewed',current,{id,expiresOn:expires,nextDueOn:due});
  return {id};
}

export async function dueSubscriptions(db:PoolClient,org:string) {
  const {rows} = await db.query<{id:string}>(`
    SELECT s.id FROM city_crm.financial_subscriptions s
    JOIN city_crm.clients c ON c.organization_id=s.organization_id AND c.id=s.client_id AND c.deleted_at IS NULL
    WHERE s.organization_id=$1 AND s.state='active'
      AND (s.kind<>'recurring' OR s.expires_on IS NULL OR s.next_due_on<=s.expires_on)
      AND s.next_due_on-s.reminder_days[1]<=(now() AT TIME ZONE 'Europe/Athens')::date
      AND NOT EXISTS (SELECT 1 FROM city_crm.financial_billing_cycles y
        WHERE y.organization_id=s.organization_id AND y.subscription_id=s.id AND y.due_on=s.next_due_on)
    ORDER BY s.next_due_on,s.id LIMIT 20
  `,[org]);
  return rows;
}

export async function generateBillingCycle(db:PoolClient,org:string,user:string,id:string) {
  const original=await subscription(db,org,id);
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':financial:client:'+original.client_id]);
  const s=await subscription(db,org,id);
  if (s.state!=='active') return false;
  const {rows:[clock]}=await db.query<{date:string;due:boolean}>(`
    SELECT ((now() AT TIME ZONE 'Europe/Athens')::date)::text AS date,
      $1::date-$2::integer<=(now() AT TIME ZONE 'Europe/Athens')::date AS due
  `,[s.next_due_on,s.reminder_days[0]]);
  if (s.kind==='recurring'&&s.expires_on&&s.next_due_on>s.expires_on)return false;
  if (!clock.due||s.kind!=='recurring'&&s.last_due_on===s.next_due_on) return false;
  const {configuration:{reminderTime}}=await readDocumentSettings(db,org);
  const result=await applyFinancialAction(db,org,user,randomUUID(),financialAction({
    action:'save',intent:'finalize',clientId:s.client_id,title:s.title+' · '+cityDate(s.next_due_on),
    category:s.category,description:s.description,agreedOn:clock.date,recipientEmail:s.recipient_email,
    currency:s.currency,amount:centsInput(s.total_cents),vat:centsInput(s.vat_cents),vatIncluded:true,
    installments:[],singleDueOn:s.next_due_on
  })) as {id:string;requestId:string};
  await db.query('INSERT INTO city_crm.financial_billing_cycles (organization_id,subscription_id,agreement_id,due_on) VALUES ($1,$2,$3,$4)',
    [org,id,result.id,s.next_due_on]);
  if (s.kind==='recurring') await db.query(`
    UPDATE city_crm.financial_subscriptions SET next_due_on=$3,version=version+1 WHERE organization_id=$1 AND id=$2
  `,[org,id,advanceBillingDate(s.next_due_on,s.billing_months,s.billing_day)]);
  await db.query(`
    UPDATE city_crm.financial_email_queue q SET scheduled_on=$3::date-$4::integer,
      next_attempt_at=($3::date-$4::integer+$5::time) AT TIME ZONE 'Europe/Athens'
    FROM city_crm.financial_documents d
    WHERE d.organization_id=$1 AND d.request_id=$2 AND q.organization_id=d.organization_id AND q.document_id=d.id
      AND q.schedule_key='initial'
  `,[org,result.requestId,s.next_due_on,s.reminder_days[0],reminderTime]);
  await db.query(`
    INSERT INTO city_crm.financial_email_queue (organization_id,document_id,recipient,schedule_key,scheduled_on,next_attempt_at)
    SELECT q.organization_id,q.document_id,q.recipient,'reminder-'||days,$3::date-days,
      ($3::date-days+$5::time) AT TIME ZONE 'Europe/Athens'
    FROM city_crm.financial_email_queue q JOIN city_crm.financial_documents d
      ON d.organization_id=q.organization_id AND d.id=q.document_id
    CROSS JOIN unnest($4::integer[]) days
    WHERE d.organization_id=$1 AND d.request_id=$2 AND q.schedule_key='initial'
  `,[org,result.requestId,s.next_due_on,s.reminder_days.slice(1),reminderTime]);
  return true;
}

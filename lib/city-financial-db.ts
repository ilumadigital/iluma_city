import 'server-only';
import { nexiPaymentSql } from './city-payment-source';
import { agreementStatusSql } from './city-agreement-status';
import type { AgreementCounts, AgreementView } from './city-financial-types';
import { createHash, randomUUID } from 'node:crypto';
import { prepareMatches } from './city-deposit-match';
import { isOldDeposit } from './city-deposit-date';
import type { PoolClient } from 'pg';
import type { FinancialAction } from './city-financial-actions';
import type { FinancialAgreement, FinancialPayment, FinancialReceivable, FinancialTotals } from './city-financial-types';
import type { FinancialAgreementInput } from './city-financial-fields';
import { createDocument, readDocumentBanks, readDocumentSettings, type DocumentFields, type FinancialDocument } from './city-financial-documents';
import { linkUrl, paymentPortalConfig } from './city-payment-links';
import { CityAccessError } from './city-tenant';

type Context = { db: PoolClient; org: string; user: string; clientId: string };

export const liveAllocations = `
  SELECT a.organization_id,a.receivable_id,a.amount_cents,a.payment_id
  FROM city_crm.financial_allocations a
  WHERE a.organization_id=$1
    AND NOT EXISTS (
      SELECT 1 FROM city_crm.financial_payments x
      WHERE x.organization_id=a.organization_id AND x.reversed_payment_id=a.payment_id
    )`;

// The references are independent of monetary aggregation. One payment may cover
// multiple installments, and one installment may reference several invoices.
export const installmentMarks = `ARRAY(
  SELECT DISTINCT i.invoice_mark FROM live x
  JOIN city_crm.financial_invoice_allocations i
    ON i.organization_id=x.organization_id AND i.payment_id=x.payment_id AND i.voided_at IS NULL
  WHERE x.organization_id=r.organization_id AND x.receivable_id=r.id AND i.client_id=r.client_id
  ORDER BY i.invoice_mark)`;
export const paymentMarks = `ARRAY(
  SELECT DISTINCT i.invoice_mark FROM city_crm.financial_invoice_allocations i
  WHERE i.organization_id=p.organization_id AND i.payment_id=p.id AND i.client_id=p.client_id
    AND i.voided_at IS NULL AND p.reversed_payment_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM city_crm.financial_payments x
      WHERE x.organization_id=p.organization_id AND x.reversed_payment_id=p.id)
  ORDER BY i.invoice_mark)`;

const agreementFields = `
  a.id,a.contract_url,a.client_id,c.name AS client_name,a.title,a.category,a.description,a.offer_reference,
  a.agreed_on::text,a.starts_on::text,a.ends_on::text,a.notes,a.recipient_email,
  a.currency,a.net_cents::text,a.vat_cents::text,a.total_cents::text,a.vat_included,a.vat_rate_bps,
  a.draft_plan,a.version,a.finalized_at::text`;

const receivableFields = `
  r.id,r.agreement_id,r.ordinal,r.label,r.amount_cents::text,
  r.due_on::text,r.activate_on::text,r.milestone,r.description,r.notes,
  q.id AS request_id,(q.issued_at AT TIME ZONE 'Europe/Athens')::date::text AS issued_on,EXISTS(SELECT 1 FROM city_crm.collection_holds h WHERE h.organization_id=q.organization_id AND h.request_id=q.id AND h.restored_at IS NULL) AS held,
  (SELECT nonce FROM city_crm.financial_public_links l WHERE l.organization_id=q.organization_id AND l.request_id=q.id
    AND l.revoked_at IS NULL AND expires_at>now()) AS link_nonce,
  (SELECT id FROM city_crm.financial_documents WHERE organization_id=r.organization_id AND request_id=q.id) AS document_id,
  latest_mail.id AS last_email_id,latest_mail.status AS email_status,
  COALESCE((SELECT sum(a.amount_cents) FROM live a WHERE a.receivable_id=r.id),0)::text AS paid_cents`;

const paymentFields = `
  ${nexiPaymentSql} AS nexi,
  p.id,p.currency,p.amount_cents::text,p.received_on::text,p.method,p.reference,p.notes,p.reversed_payment_id,
  (SELECT id FROM city_crm.financial_documents WHERE organization_id=p.organization_id AND payment_id=p.id) AS document_id,
  (SELECT COALESCE(mail.finished_as,'queued') FROM city_crm.financial_email_queue mail
    JOIN city_crm.financial_documents doc ON doc.organization_id=mail.organization_id AND doc.id=mail.document_id
    WHERE doc.organization_id=p.organization_id AND doc.payment_id=p.id AND mail.schedule_key='initial') AS email_status,
  EXISTS (SELECT 1 FROM city_crm.financial_payments x WHERE x.organization_id=p.organization_id
    AND x.reversed_payment_id=p.id) AS reversed,
  COALESCE((SELECT sum(a.amount_cents) FROM city_crm.financial_allocations a
    WHERE a.organization_id=p.organization_id AND a.payment_id=p.id),0)::text AS allocated_cents`;

const fromReceivables = `
  FROM city_crm.financial_receivables r
  LEFT JOIN city_crm.financial_payment_requests q
    ON q.organization_id=r.organization_id AND q.receivable_id=r.id
  LEFT JOIN LATERAL (
    SELECT mail.id,COALESCE(mail.finished_as,'queued') AS status
    FROM city_crm.financial_documents doc JOIN city_crm.financial_email_queue mail
      ON mail.organization_id=doc.organization_id AND mail.document_id=doc.id
    WHERE doc.organization_id=q.organization_id AND doc.request_id=q.id
      AND (mail.schedule_key='initial' OR mail.schedule_key LIKE 'manual:%')
    ORDER BY mail.created_at DESC,mail.id DESC LIMIT 1
  ) latest_mail ON true`;

// Shared by Backstage, the CRM and customer statement exports.
export const financialTotalsSql = `contract_totals AS (
      SELECT r.currency,sum(r.amount_cents) AS agreed,
        sum(COALESCE(a.paid,0)) AS paid,
        sum(r.amount_cents-COALESCE(a.paid,0)) FILTER (WHERE q.id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM city_crm.collection_holds h WHERE h.organization_id=q.organization_id AND h.request_id=q.id AND h.restored_at IS NULL)) AS open,
        sum(r.amount_cents-COALESCE(a.paid,0)) FILTER (WHERE q.id IS NULL) AS future
      ${fromReceivables}
      LEFT JOIN (SELECT receivable_id,sum(amount_cents) AS paid FROM live GROUP BY receivable_id) a
        ON a.receivable_id=r.id
      WHERE r.organization_id=$1 AND NOT EXISTS(SELECT 1 FROM city_crm.office_events ev WHERE ev.organization_id=r.organization_id AND ev.target=r.agreement_id AND ev.kind='archive' AND ev.state='hidden') AND ($2::uuid IS NULL OR r.client_id=$2)
      GROUP BY r.currency
    ),
    receipt_totals AS (
      SELECT p.currency,sum(p.amount_cents) AS collected,
        sum(p.amount_cents-COALESCE(a.allocated,0)) AS credit
      FROM city_crm.financial_payments p
      LEFT JOIN (SELECT payment_id,sum(amount_cents) AS allocated FROM city_crm.financial_allocations
        WHERE organization_id=$1 GROUP BY payment_id) a ON a.payment_id=p.id
      WHERE p.organization_id=$1 AND ($2::uuid IS NULL OR p.client_id=$2)
        AND p.reversed_payment_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM city_crm.financial_payments x
          WHERE x.organization_id=p.organization_id AND x.reversed_payment_id=p.id)
      GROUP BY p.currency
    ),
    totals AS (
      SELECT currency,COALESCE(agreed,0)::text AS agreed_cents,COALESCE(paid,0)::text AS paid_cents,
        COALESCE(open,0)::text AS open_cents,COALESCE(future,0)::text AS future_cents,
        COALESCE(collected,0)::text AS collected_cents,COALESCE(credit,0)::text AS credit_cents
      FROM contract_totals FULL OUTER JOIN receipt_totals USING (currency)
    )`;

export async function readFinancialWorkspace(db: PoolClient, org: string, clientId: string | null, offset: number,
  filters: {view?:AgreementView|null;query?:string;focus?:string|null} = {}) {
  // Read the entire view from one PostgreSQL snapshot. Cast money to strings for lossless JSON.
  const pageSize = 20;
  const { rows: [view] } = await db.query<{
    agreements: FinancialAgreement[]; counts: AgreementCounts; matches: number;
    receivables: Array<Omit<FinancialReceivable,'payment_url'> & {link_nonce:string|null}>;
    payments: FinancialPayment[]; totals: FinancialTotals[];
  }>(`
    WITH live AS MATERIALIZED (${liveAllocations}),
    statuses AS (${agreementStatusSql}),
    scoped AS MATERIALIZED (
      SELECT s.*,a.created_at,a.finalized_at IS NULL AND s.settlement IS NULL AS draft,
        a.finalized_at IS NOT NULL AND s.settlement IS NULL AS complete,
        ($6='' OR position(lower($6) IN lower(concat_ws(' ',c.name,a.title,a.offer_reference,a.category)))>0) AS matched
      FROM statuses s JOIN city_crm.financial_agreements a ON a.organization_id=$1 AND a.id=s.id
      JOIN city_crm.clients c ON c.organization_id=a.organization_id AND c.id=a.client_id
      WHERE ($2::uuid IS NULL OR a.client_id=$2)
    ),
    filtered AS (
      SELECT s.*,s.id=$7::uuid AS focused FROM scoped s
      WHERE matched AND CASE
        WHEN $5::text IS NULL THEN true
        WHEN $5='archive' THEN archived
        WHEN $5='pending' THEN attention IS NOT NULL
        WHEN $5='settlement' THEN attention='settlement'
        WHEN $5='draft' THEN draft AND NOT archived
        WHEN $5='final' THEN complete AND NOT archived
        ELSE NOT archived END
    ),
    selected AS (
      SELECT *,row_number() OVER (ORDER BY focused DESC NULLS LAST,
        (attention IS NOT NULL) DESC,created_at DESC,id DESC) AS position_in_list
      FROM filtered ORDER BY position_in_list LIMIT $3 OFFSET $4
    ),
    agreement_page AS (
      SELECT ${agreementFields},a.created_at,c.phone,c.email AS client_email,s.source_offer,s.settlement,s.archived,s.attention,s.position_in_list,
        CASE WHEN s.settlement IS NOT NULL THEN (SELECT acceptance->'plan' FROM city_crm.proposals
          WHERE organization_id=$1 AND id=s.source_offer) END AS original_plan,
        (SELECT w.title FROM city_crm.project_agreements j JOIN city_crm.work_items w ON w.organization_id=j.organization_id AND w.id=j.card_id WHERE j.organization_id=$1 AND j.agreement_id=a.id AND j.released_at IS NULL) AS project,
        COALESCE((SELECT sum(a2.amount_cents) FROM live a2
          JOIN city_crm.financial_receivables r ON r.organization_id=a2.organization_id AND r.id=a2.receivable_id
          WHERE r.agreement_id=a.id),0)::text AS paid_cents
      FROM selected s JOIN city_crm.financial_agreements a ON a.organization_id=$1 AND a.id=s.id
      JOIN city_crm.clients c ON c.organization_id=a.organization_id AND c.id=a.client_id
    ),
    installments AS (
      SELECT ${receivableFields},${installmentMarks} AS invoice_marks,
      (SELECT max(pay.received_on)::text FROM live l JOIN city_crm.financial_payments pay
        ON pay.organization_id=l.organization_id AND pay.id=l.payment_id WHERE l.receivable_id=r.id) AS last_received_on,
      (SELECT string_agg(info,' · ') FROM (
      SELECT p.received_on::text||' '||CASE WHEN p.reference LIKE 'Nexi %' THEN 'Nexi' WHEN p.method='bank_transfer' THEN 'Κατάθεση' WHEN p.method='cash' THEN 'Μετρητά' ELSE 'Λοιπά' END||' '||(l.amount_cents/100.0)::numeric(18,2)::text||' '||p.currency AS info
      FROM live l JOIN city_crm.financial_payments p ON p.organization_id=$1 AND p.id=l.payment_id WHERE l.receivable_id=r.id
      UNION ALL SELECT 'Καταθετήριο προς έλεγχο' FROM city_crm.financial_bank_submissions b WHERE b.organization_id=$1 AND b.request_id=q.id AND b.state='pending') m) AS movements
      ${fromReceivables} JOIN agreement_page p ON p.id=r.agreement_id
      WHERE r.organization_id=$1
    ),
    payments AS (
      SELECT ${paymentFields},${paymentMarks} AS invoice_marks,p.created_at FROM city_crm.financial_payments p
      WHERE p.organization_id=$1 AND p.client_id=$2 AND NOT EXISTS (
        SELECT 1 FROM city_crm.record_deletions d WHERE d.organization_id=p.organization_id
          AND d.kind='payment' AND d.target=coalesce(p.reversed_payment_id,p.id))
      ORDER BY p.created_at DESC,p.id DESC LIMIT 30
    ),
    ${financialTotalsSql}
    SELECT
      (SELECT jsonb_build_object(
        'current',count(*) FILTER(WHERE NOT archived),
        'pending',count(*) FILTER(WHERE attention IS NOT NULL),
        'settlement',count(*) FILTER(WHERE attention='settlement'),
        'draft',count(*) FILTER(WHERE draft AND NOT archived),
        'final',count(*) FILTER(WHERE complete AND NOT archived),
        'archive',count(*) FILTER(WHERE archived)) FROM scoped) AS counts,
      (SELECT count(*)::int FROM filtered) AS matches,
      COALESCE((SELECT jsonb_agg(to_jsonb(a)-'position_in_list' ORDER BY a.position_in_list) FROM agreement_page a),'[]') AS agreements,
      COALESCE((SELECT jsonb_agg(r ORDER BY r.ordinal) FROM installments r),'[]') AS receivables,
      COALESCE((SELECT jsonb_agg(p ORDER BY p.created_at DESC,p.id DESC) FROM payments p),'[]') AS payments,
      COALESCE((SELECT jsonb_agg(t ORDER BY t.currency) FROM totals t),'[]') AS totals
    `, [org,clientId,pageSize+1,offset,filters.view??null,filters.query??'',filters.focus??null]);
  const agreements = view.agreements.slice(0,pageSize);
  const showing = new Set(agreements.map(agreement => agreement.id));
  return {
    ...view, agreements,
    receivables:view.receivables.filter(row=>showing.has(row.agreement_id)).map(({link_nonce,...row})=>({
      ...row,payment_url:link_nonce ? linkUrl(link_nonce,org) : null
    })),
    publicLinks:paymentPortalConfig()?.org===org,
    more:view.agreements.length > pageSize, organizationId:org
  };
}

async function getAgreement({db,org,clientId}: Context, id: string) {
  const { rows: [row] } = await db.query<FinancialAgreement>(`
    SELECT ${agreementFields},'0' AS paid_cents
    FROM city_crm.financial_agreements a
    JOIN city_crm.clients c ON c.organization_id=a.organization_id AND c.id=a.client_id
    WHERE a.organization_id=$1 AND a.client_id=$2 AND a.id=$3
  `, [org,clientId,id]);
  if (!row) throw new CityAccessError(404,'Η συμφωνία δεν βρέθηκε.');
  return row;
}

async function getReceivable({db,org,clientId}: Context, id: string) {
  const { rows: [row] } = await db.query<FinancialReceivable & { currency: string; link_nonce:string|null }>(`
    WITH live AS (${liveAllocations})
    SELECT ${receivableFields},r.currency,
      EXISTS(SELECT 1 FROM city_crm.financial_agreements a WHERE a.organization_id=r.organization_id
        AND a.id=r.agreement_id AND a.draft_plan->0->>'receivedOn' IS NOT NULL) AS historical
    ${fromReceivables}
    WHERE r.organization_id=$1 AND NOT EXISTS(SELECT 1 FROM city_crm.office_events ev WHERE ev.organization_id=r.organization_id AND ev.target=r.agreement_id AND ev.kind='archive' AND ev.state='hidden') AND r.client_id=$2 AND r.id=$3
  `, [org,clientId,id]);
  if (!row) throw new CityAccessError(404,'Η δόση δεν βρέθηκε.');
  return row;
}

async function getPayment({db,org,clientId}: Context, id: string) {
  const { rows: [row] } = await db.query<FinancialPayment>(`
    SELECT ${paymentFields} FROM city_crm.financial_payments p
    WHERE p.organization_id=$1 AND p.client_id=$2 AND p.id=$3
  `, [org,clientId,id]);
  if (!row) throw new CityAccessError(404,'Η είσπραξη δεν βρέθηκε.');
  if (row.reversed || row.reversed_payment_id)
    throw new CityAccessError(409,'Η κίνηση έχει αντιλογιστεί ή είναι ήδη αντιλογισμός.');
  return row;
}

async function documentContext({db,org,clientId}: Context,receivableId: string|null) {
  const {rows:[data]} = await db.query<{
    clientName:string; clientDetails:string; clientEmail:string|null; projectTitle:string;
    itemLabel:string; itemDescription:string; dueOn:string|null; recipientEmail:string|null;
    amountCents:string|null; totalCents:string|null; vatCents:string|null; priorCents:string;
  }>(`
    SELECT c.name AS "clientName",concat_ws(' · ',NULLIF(concat_ws(' ',b.vat_country,b.vat_number),''),
      b.billing_address,c.city) AS "clientDetails",c.email AS "clientEmail",
      COALESCE(a.title,'') AS "projectTitle",COALESCE(r.label,'') AS "itemLabel",COALESCE(r.description,'') AS "itemDescription",
      r.due_on::text AS "dueOn",a.recipient_email AS "recipientEmail",
      r.amount_cents::text AS "amountCents",a.total_cents::text AS "totalCents",a.vat_cents::text AS "vatCents",
      COALESCE((SELECT sum(prior.amount_cents) FROM city_crm.financial_receivables prior
        WHERE prior.organization_id=r.organization_id AND prior.agreement_id=r.agreement_id AND prior.ordinal<r.ordinal),0)::text AS "priorCents"
    FROM city_crm.clients c
    LEFT JOIN city_crm.client_billing_profiles b ON b.organization_id=c.organization_id AND b.client_id=c.id
    LEFT JOIN city_crm.financial_receivables r ON r.organization_id=c.organization_id AND r.client_id=c.id AND r.id=$3
    LEFT JOIN city_crm.financial_agreements a ON a.organization_id=r.organization_id AND a.id=r.agreement_id
    WHERE c.organization_id=$1 AND c.id=$2
  `,[org,clientId,receivableId]);
  return data;
}

function proportionateVat(total: bigint,vat: bigint,offset: bigint,amount: bigint) {
  const roundedShare = (value:bigint) => (value*vat+total/BigInt(2))/total;
  return roundedShare(offset+amount)-roundedShare(offset);
}

export async function previewAgreementProforma(db:PoolClient,org:string,user:string,input:FinancialAgreementInput) {
  const identity=await documentContext({db,org,user,clientId:input.clientId},null);
  if (!identity) throw new CityAccessError(404,'Ο πελάτης δεν βρέθηκε.');
  const template=await readDocumentSettings(db,org);
  const banks=await readDocumentBanks(db,org,input.currency);
  const item=input.draftPlan[0];
  const amount=BigInt(item.amountCents);
  const vat=proportionateVat(BigInt(input.totalCents),BigInt(input.vatCents),BigInt(0),amount);
  const document:FinancialDocument={
    id:'preview',kind:'proforma',number:'ΠΡΟΕΠΙΣΚΟΠΗΣΗ',pdf:null,
    snapshot:{
      clientName:identity.clientName,clientDetails:identity.clientDetails,customerEmail:identity.clientEmail,banks,
      projectTitle:input.title,itemLabel:item.label,itemDescription:item.description,dueOn:item.dueOn,
      receivedOn:null,method:null,transactionReference:null,currency:input.currency,
      amountCents:item.amountCents,netCents:String(amount-vat),vatCents:String(vat),
      issuedAt:new Date().toISOString(),settingsVersion:template.version,settings:template.configuration
    }
  };
  return {document,recipient:input.recipientEmail??identity.clientEmail};
}

async function issueRequest(context: Context, receivableId: string,noEmail=false,deliveryEmail?:string) {
  const {db,org,clientId} = context;
  const receivable = await getReceivable(context,receivableId);
  const { rows: [request] } = await db.query<{ id: string }>(`
    INSERT INTO city_crm.financial_payment_requests (organization_id,receivable_id)
    VALUES ($1,$2) RETURNING id
  `, [org,receivableId]);
  const details = await documentContext(context,receivableId);
  const amount = BigInt(receivable.amount_cents);
  const vat = proportionateVat(BigInt(details.totalCents!),BigInt(details.vatCents!),BigInt(details.priorCents),amount);
  const {clientName,clientDetails,projectTitle,itemLabel,itemDescription,dueOn} = details;
  await createDocument(db,org,clientId,'proforma',request.id,noEmail?null:deliveryEmail??details.recipientEmail??details.clientEmail,{
    clientName,clientDetails,customerEmail:details.clientEmail,projectTitle,itemLabel,itemDescription,dueOn,receivedOn:null,
    method:null,transactionReference:null,currency:receivable.currency as DocumentFields['currency'],
    amountCents:String(amount),netCents:String(amount-vat),vatCents:String(vat)
  });
  await db.query(`
    INSERT INTO city_crm.financial_public_links (organization_id,request_id,expires_at)
    VALUES ($1,$2,GREATEST(now()+interval '60 days',($3::date + time '00:00') AT TIME ZONE 'Europe/Athens'+interval '30 days'))
  `,[org,request.id,receivable.due_on]);
  return request.id;
}

async function saveAgreement(context: Context, action: Extract<FinancialAction, {action:'save'}>, hold:boolean) {
  const {db,org,clientId} = context;
  const input = action.agreement;
  const deposit = action.priorDeposit;
  const historical = Boolean(input.draftPlan[0]?.receivedOn);
  if (historical && (hold || deposit || action.resolution || !input.draftPlan.every(item=>item.receivedOn)))
    throw new CityAccessError(400,'Έλεγξε τις πληρωμές της παλιάς συμφωνίας.');
  if (deposit && (hold || action.intent!=='finalize' || action.resolution || !isOldDeposit(deposit.receivedOn)))
    throw new CityAccessError(400,'Η παλιά κατάθεση πρέπει να έχει γίνει τουλάχιστον 3 ημέρες πριν από σήμερα.');
  const link=await prepareMatches(context,action.invoiceMarks??[],deposit?[deposit.amountCents]:historical?input.draftPlan.map(i=>i.amountCents):[]);
  const before = action.id ? await getAgreement(context,action.id) : null;
  if (before && before.version !== action.version)
    throw new CityAccessError(409,'Η συμφωνία άλλαξε ή έχει ήδη οριστικοποιηθεί. Ανανέωσε τη σελίδα.');
  if(action.id){
    await db.query('SELECT id FROM city_crm.financial_agreements WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,action.id]);
    const events=(await db.query("SELECT kind,state FROM city_crm.office_events WHERE organization_id=$1 AND target=$2",[org,action.id])).rows;
    if(events.some(e=>e.kind==='archive'&&e.state==='hidden'))throw new CityAccessError(409,'Κάνε πρώτα επαναφορά.');
    const pending=events.some(e=>e.kind==='settlement'&&e.state==='pending');
    if (historical && pending) throw new CityAccessError(409,'Η συμφωνία έχει εκκρεμή διακανονισμό.');
    if(before?.finalized_at&&(!pending||action.intent!=='finalize'))throw new CityAccessError(409,'Η συμφωνία έχει ήδη οριστικοποιηθεί.');
    if(action.intent==='finalize'&&pending){
      if(before){input.agreedOn=before.agreed_on;input.startsOn=before.starts_on??before.agreed_on}
      if(!action.resolution)throw new CityAccessError(409,'Επίλεξε απόφαση διακανονισμού.');
      const offer=(await db.query('SELECT acceptance,amount_cents,vat_cents FROM city_crm.proposals WHERE organization_id=$1 AND agreement_id=$2 ORDER BY resolved_at DESC,id LIMIT 1',[org,action.id])).rows[0];
      if(!offer||input.totalCents!==String(offer.amount_cents)||input.vatCents!==String(offer.vat_cents)||input.currency!=='EUR')throw new CityAccessError(409,'Διατήρησε τα ποσά της προσφοράς.');
      if(action.resolution==='fallback'){
        if(!Array.isArray(offer.acceptance?.plan)||!offer.acceptance.plan.length)
          throw new CityAccessError(409,'Λείπει το αρχικό πλάνο του πελάτη. Έλεγξε την προσφορά.');
        input.draftPlan=offer.acceptance.plan;
      }
      await db.query("UPDATE city_crm.office_events SET state=$3,actor=current_setting('app.city_user_id') WHERE organization_id=$1 AND kind='settlement' AND target=$2",[org,action.id,action.resolution]);
    }
  }
  const fields = [input.title,input.category,input.description,input.offerReference,input.agreedOn,input.startsOn,
    input.endsOn,input.notes,input.recipientEmail,input.currency,input.netCents,input.vatCents,input.totalCents,
    input.vatIncluded,JSON.stringify(input.draftPlan.map(i=>({...i,activateOn:null}))),action.intent==='finalize',action.contract||null,input.vatRateBps??null];
  const { rows: [row] } = action.id
    ? await db.query<{id:string}>(`
      UPDATE city_crm.financial_agreements
      SET contract_url=$19,vat_rate_bps=$20,title=$3,category=$4,description=$5,offer_reference=$6,agreed_on=$7,starts_on=$8,ends_on=$9,
        notes=$10,recipient_email=$11,currency=$12,net_cents=$13,vat_cents=$14,total_cents=$15,vat_included=$16,
        draft_plan=$17,finalized_at=CASE WHEN $18 THEN coalesce(finalized_at,now()) END,version=version+1
      WHERE organization_id=$1 AND client_id=$2 AND id=$21
      RETURNING id
    `, [org,clientId,...fields,action.id])
    : await db.query<{id:string}>(`
      INSERT INTO city_crm.financial_agreements (organization_id,client_id,title,category,description,offer_reference,
        agreed_on,starts_on,ends_on,notes,recipient_email,currency,net_cents,vat_cents,total_cents,vat_included,
        draft_plan,finalized_at,contract_url,vat_rate_bps)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,CASE WHEN $18 THEN now() END,$19,$20)
      RETURNING id
    `, [org,clientId,...fields]);

  let requestId = null;
  let depositPaymentId: string | undefined;
  if (action.intent==='finalize'&&!hold) {
    const { rows: installments } = await db.query<{ id: string; ordinal: number }>(`
      WITH inserted AS (
        INSERT INTO city_crm.financial_receivables (organization_id,client_id,agreement_id,ordinal,
          label,amount_cents,currency,due_on,activate_on,milestone,description,notes)
        SELECT $1,$2,$3,ordinality, data->>'label',(data->>'amountCents')::bigint,$4,
          (data->>'dueOn')::date,NULL::date,data->>'milestone',data->>'description',data->>'notes'
        FROM jsonb_array_elements($5::jsonb) WITH ORDINALITY AS plan(data,ordinality)
        RETURNING id,ordinal
      )
      SELECT id,ordinal FROM inserted ORDER BY ordinal
    `, [org,clientId,row.id,input.currency,JSON.stringify(input.draftPlan)]);
    if (historical) {
      // Paid before entry. No payment requests, public links or mail jobs, even for today's payments.
      // All allocations and receipt records share the enclosing transaction and its idempotency key.
      for (const installment of installments) {
        const item = input.draftPlan[installment.ordinal-1];
        const receipt=await applyFinancialAction(db,org,context.user,randomUUID(),{
          action:'collect',clientId,receivableId:installment.id,currency:input.currency,
          method:'bank_transfer',amountCents:item.amountCents,receivedOn:item.receivedOn!,
          reference:'',notes:'',sendReceipt:false,
        }) as {paymentId:string};
        await link?.(installment.ordinal-1,receipt.paymentId);
      }
    } else {
      requestId = await issueRequest(context,installments[0].id,Boolean(deposit) || action.noEmail, action.deliveryEmail);
    }
    if (deposit) {
      // Both entries commit together. The outer idempotency key protects the entire operation.
      const receipt = await applyFinancialAction(db,org,context.user,randomUUID(),{
        action:'collect',clientId,receivableId:installments[0].id,currency:input.currency,
        method:'bank_transfer',...deposit,reference:'',notes:'',sendReceipt:false,
      },link?'matched-deposit':'issue') as {paymentId:string};
      await link?.(0,receipt.paymentId);
      depositPaymentId = receipt.paymentId;
    }
  }
  return {
    agreementId: row.id, before,
    after: {...await getAgreement(context,row.id), requestId, ...(depositPaymentId?{depositPaymentId}:{})}
  };
}

async function addAllocation(context: Context, paymentId: string, receivable: FinancialReceivable & {currency:string}, amount: bigint) {
  if (amount <= BigInt(0)) return;
  await context.db.query(`
    INSERT INTO city_crm.financial_allocations (organization_id,client_id,currency,payment_id,receivable_id,amount_cents)
    VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (organization_id,payment_id,receivable_id)
    DO UPDATE SET amount_cents=financial_allocations.amount_cents+EXCLUDED.amount_cents
  `, [context.org,context.clientId,receivable.currency,paymentId,receivable.id,String(amount)]);
}

async function collect(context: Context, action: Extract<FinancialAction,{action:'collect'}>, matched:boolean) {
  const {db,org,clientId,user} = context;
  const target = action.receivableId ? await getReceivable(context,action.receivableId) : null;
  if (target && target.currency!==action.currency) throw new CityAccessError(409,'Το νόμισμα της δόσης διαφέρει.');
  const {rows:[payment]} = await db.query<{ id: string }>(`
    INSERT INTO city_crm.financial_payments
      (organization_id,client_id,currency,amount_cents,received_on,method,reference,notes,created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id
  `, [org,clientId,action.currency,action.amountCents,action.receivedOn,action.method,action.reference,action.notes,user]);
  // Imported agreements were already billed. A matched prior deposit also has its invoice.
  if(!target?.historical && !matched) await db.query(`INSERT INTO city_crm.office_events(organization_id,kind,target,state,detail)
    VALUES($1,'invoice',$2,'open',$3) ON CONFLICT DO NOTHING`,
    [org,payment.id,action.method==='bank_transfer'?'Τραπεζική μεταφορά':
      action.method==='cash'?'Μετρητά':action.reference.startsWith('Nexi CL')?'Nexi':'Άλλη είσπραξη']);
  let allocated = BigInt(0);
  if (target) {
    const balance = BigInt(target.amount_cents)-BigInt(target.paid_cents);
    const received = BigInt(action.amountCents);
    allocated = received > balance ? balance : received;
    await addAllocation(context,payment.id,target,allocated);
  }
  const details = await documentContext(context,target?.id??null);
  const {clientName,clientDetails,projectTitle,itemLabel,itemDescription} = details;
  const related=target?.request_id ? (await db.query<{number:string}>(
    "SELECT number FROM city_crm.financial_documents WHERE organization_id=$1 AND request_id=$2 AND kind='proforma'",
    [org,target.request_id])).rows[0] : undefined;
  const remaining=target ? String(BigInt(target.amount_cents)-BigInt(target.paid_cents)-allocated) : undefined;
  // Decide at entry time, independently of any checkbox or subsequent mail retry.
  const oldDeposit = action.method==='bank_transfer' && isOldDeposit(action.receivedOn);
  const documentId = await createDocument(db,org,clientId,'collection_receipt',payment.id,
    action.sendReceipt && !oldDeposit && !target?.historical ? action.deliveryEmail??details.recipientEmail??details.clientEmail : null,{
      clientName,clientDetails,customerEmail:details.clientEmail,relatedProforma:related?.number,
      remainingCents:remaining,projectTitle,itemLabel,itemDescription,dueOn:null,
      receivedOn:action.receivedOn,method:action.method,transactionReference:action.reference,
      currency:action.currency,amountCents:action.amountCents,netCents:null,vatCents:null
    });
  return {agreementId:target?.agreement_id??null,before:target,after:{
    paymentId:payment.id,documentId,...(oldDeposit?{oldDeposit:true}:{}),amountCents:action.amountCents,allocatedCents:String(allocated),
    creditCents:String(BigInt(action.amountCents)-allocated),receivableId:target?.id??null
  }};
}

async function allocate(context: Context, action: Extract<FinancialAction,{action:'allocate'}>) {
  const payment = await getPayment(context,action.paymentId);
  const target = await getReceivable(context,action.receivableId);
  const amount = BigInt(action.amountCents);
  if (payment.currency!==target.currency || amount>BigInt(payment.amount_cents)-BigInt(payment.allocated_cents) ||
      amount>BigInt(target.amount_cents)-BigInt(target.paid_cents))
    throw new CityAccessError(409,'Έλεγξε το νόμισμα, το διαθέσιμο πιστωτικό και το υπόλοιπο της δόσης.');
  await addAllocation(context,payment.id,target,amount);
  return {agreementId:target.agreement_id,before:{payment,target},
    after:{paymentId:payment.id,receivableId:target.id,allocatedCents:String(amount)}};
}

async function reverse(context: Context, action: Extract<FinancialAction,{action:'reverse'}>) {
  const {db,org,clientId,user} = context;
  const payment = await getPayment(context,action.paymentId);
  if (payment.nexi) throw new CityAccessError(409,'Οι πληρωμές Nexi δεν διαγράφονται ή αντιλογίζονται από εδώ.');
  if (action.receivedOn<payment.received_on)
    throw new CityAccessError(409,'Η ημερομηνία αντιλογισμού προηγείται της είσπραξης.');
  const {rows:[reversal]} = await db.query<{ id: string }>(`
    INSERT INTO city_crm.financial_payments
      (organization_id,client_id,currency,amount_cents,received_on,method,reference,notes,created_by,reversed_payment_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id
  `, [org,clientId,payment.currency,payment.amount_cents,action.receivedOn,payment.method,
    payment.reference,action.reason,user,payment.id]);
  return {agreementId:null,before:payment,after:{paymentId:payment.id,reversalId:reversal.id,amountCents:payment.amount_cents}};
}

async function changeLink(context: Context, action: Extract<FinancialAction,{action:'change_link'}>) {
  const {db,org} = context;
  const row = await getReceivable(context,action.receivableId);
  if(row.held)throw new CityAccessError(409,'Επανέφερε πρώτα την οφειλή από τα επισφαλή.');
  if (!row.request_id) throw new CityAccessError(409,'Δεν υπάρχει ενεργό αίτημα πληρωμής.');
  const {rows:[before]} = await db.query(
    'SELECT expires_at::text,revoked_at::text FROM city_crm.financial_public_links WHERE organization_id=$1 AND request_id=$2',
    [org,row.request_id]);
  const {rows:[after]} = await db.query(`
    UPDATE city_crm.financial_public_links
    SET nonce=CASE WHEN $3='renew' THEN gen_random_uuid() ELSE nonce END,
      expires_at=CASE WHEN $3='renew' THEN now()+make_interval(days=>$4) ELSE expires_at END,
      revoked_at=CASE WHEN $3='revoke' THEN now() END
    WHERE organization_id=$1 AND request_id=$2
    RETURNING expires_at::text,revoked_at::text
  `,[org,row.request_id,action.intent,action.days]);
  return {agreementId:row.agreement_id,before,after:{...after,requestId:row.request_id}};
}

async function revisePending(context:Context,action:Extract<FinancialAction,{action:'revise_pending'}>){
  const {db,org,clientId}=context;
  const a=await getAgreement(context,action.id);
  if(!a.finalized_at||a.version!==action.version)throw new CityAccessError(409,'Ανανέωσε τη συμφωνία.');
  if (a.draft_plan[0]?.receivedOn) throw new CityAccessError(409,'Η παλιά συμφωνία δεν έχει προγραμματισμένες δόσεις.');
  const plan=a.draft_plan.slice();
  let difference=BigInt(0);
  const seen=new Set<string>();
  const before=[];
  for(const item of action.rows){
    const row=await getReceivable(context,item.id);
    if(row.agreement_id!==a.id||seen.has(row.id)||row.request_id||BigInt(row.paid_cents)!==BigInt(0))
      throw new CityAccessError(409,'Μόνο ανενεργές δόσεις χωρίς πληρωμή μπορούν να αλλάξουν.');
    seen.add(row.id);
    before.push(row);
    difference+=BigInt(item.amountCents)-BigInt(row.amount_cents);
    const original=plan[row.ordinal-1];
    const digits=item.amountCents.padStart(3,'0');
    plan[row.ordinal-1]={...original,label:item.label,dueOn:item.dueOn,description:item.description,
      amountCents:item.amountCents,basis:'fixed',value:digits.slice(0,-2)+'.'+digits.slice(-2),activateOn:null};
  }
  if(difference!==BigInt(0))throw new CityAccessError(400,'Το άθροισμα των εκκρεμών δόσεων πρέπει να παραμείνει ίδιο.');
  for(const item of action.rows){
    const changed=await db.query(`UPDATE city_crm.financial_receivables SET label=$3,due_on=$4,description=$5,amount_cents=$6,activate_on=NULL
      WHERE organization_id=$1 AND id=$2`,[org,item.id,item.label,item.dueOn,item.description,item.amountCents]);
    if(!changed.rowCount)throw new CityAccessError(409,'Η δόση έχει ήδη συνδεθεί με οικονομική κίνηση.');
  }
  const changed=await db.query('UPDATE city_crm.financial_agreements SET draft_plan=$3,version=version+1 WHERE organization_id=$1 AND id=$2 AND version=$4',[org,a.id,JSON.stringify(plan),a.version]);
  if(!changed.rowCount)throw new CityAccessError(409,'Ανανέωσε τη συμφωνία.');
  return {agreementId:a.id,before,after:{rows:action.rows}};
}

// An explicit delivery reuses the issued request and PDF. Never activate a new installment here.
async function emailInstallment(context: Context, action: Extract<FinancialAction,{action:'email_installment'}>) {
  const {db,org}=context;
  const row=await getReceivable(context,action.receivableId);
  const remaining=BigInt(row.amount_cents)-BigInt(row.paid_cents);
  if (!row.request_id || row.document_id!==action.documentId || row.held || remaining<=BigInt(0))
    throw new CityAccessError(409,'Η δόση δεν είναι ενεργή ή έχει εξοφληθεί.');
  if (remaining.toString()!==action.remaining || row.last_email_id!==action.previous)
    throw new CityAccessError(409,'Το υπόλοιπο ή η τελευταία αποστολή άλλαξε. Έλεγξε ξανά τη δόση.');
  if (!row.link_nonce || !linkUrl(row.link_nonce,org))
    throw new CityAccessError(409,'Επανέκδωσε πρώτα τον σύνδεσμο πληρωμής.');
  const pending=await db.query(`SELECT 1 FROM city_crm.financial_email_queue
    WHERE organization_id=$1 AND document_id=$2 AND finished_as IS NULL
      AND (schedule_key='initial' OR schedule_key LIKE 'manual:%' OR next_attempt_at<=now())`,[org,row.document_id]);
  if(pending.rowCount)throw new CityAccessError(409,'Υπάρχει ήδη email σε αναμονή για αυτή τη δόση.');
  const {rows:[mail]}=await db.query(`INSERT INTO city_crm.financial_email_queue
    (organization_id,document_id,recipient,schedule_key)
    VALUES ($1,$2,$3,'manual:'||gen_random_uuid()::text) RETURNING id`,[org,row.document_id,action.deliveryEmail]);
  return {agreementId:row.agreement_id,before:{previous:action.previous},
    after:{receivableId:row.id,requestId:row.request_id,documentId:row.document_id,emailId:mail.id}};
}

async function activate(context: Context, action: Extract<FinancialAction,{action:'activate'}>) {
  const row = await getReceivable(context,action.receivableId);
  if (row.historical) throw new CityAccessError(409,'Η παλιά συμφωνία δεν επιτρέπει αιτήματα πληρωμής.');
  if (BigInt(row.paid_cents)>=BigInt(row.amount_cents) && !row.request_id)
    throw new CityAccessError(409,'Η δόση έχει εξοφληθεί.');
  if(!row.request_id&&!action.noEmail&&!action.deliveryEmail){
    const details=await documentContext(context,row.id);
    if(!(details.recipientEmail||details.clientEmail))throw new CityAccessError(409,'Συμπλήρωσε email στην καρτέλα του πελάτη.');
  }
  const requestId = row.request_id ?? await issueRequest(context,row.id,action.noEmail,action.deliveryEmail);
  return {agreementId:row.agreement_id,before:row,after:{receivableId:row.id,requestId}};
}

export async function dueFinancialInstallments(db: PoolClient,org: string) {
  const {rows} = await db.query<{id:string;client_id:string}>(`
    WITH live AS (${liveAllocations})
    SELECT r.id,r.client_id FROM city_crm.financial_receivables r
    WHERE r.organization_id=$1 AND r.activate_on<=(now() AT TIME ZONE 'Europe/Athens')::date
      AND NOT EXISTS (SELECT 1 FROM city_crm.financial_payment_requests q
        WHERE q.organization_id=r.organization_id AND q.receivable_id=r.id)
      AND r.amount_cents>COALESCE((SELECT sum(a.amount_cents) FROM live a WHERE a.receivable_id=r.id),0)
    ORDER BY r.activate_on,r.id LIMIT 30
  `,[org]);
  return rows;
}

export async function applyFinancialAction(
  db: PoolClient, org: string, user: string, key: string, action: FinancialAction, issuance:'issue'|'await-settlement'|'matched-deposit'='issue'
): Promise<unknown> {
  const {clientId} = action;
  // Serialize mutations of a client's financial positions, and bind retries to the original payload.
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':financial:client:'+clientId]);
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':financial:key:'+user+':'+key]);
  const hash = createHash('sha256').update(JSON.stringify(action)).digest('hex');
  const {rows:[prior]} = await db.query<{request_hash:string;after_state:unknown}>(`
    SELECT request_hash,after_state FROM city_crm.financial_changes
    WHERE organization_id=$1 AND actor_user_id=$2 AND idempotency_key=$3
  `, [org,user,key]);
  if (prior) {
    if (prior.request_hash!==hash) throw new CityAccessError(409,'Η ίδια αίτηση έχει ήδη καταχωριστεί με άλλα στοιχεία.');
    return prior.after_state;
  }
  const client = await db.query<{deleted_at:string|null}>(
    'SELECT deleted_at FROM city_crm.clients WHERE organization_id=$1 AND id=$2', [org,clientId]
  );
  if (!client.rows.length) throw new CityAccessError(404,'Ο πελάτης δεν βρέθηκε.');
  if (client.rows[0].deleted_at && (action.action==='save'||action.action==='email_installment')) throw new CityAccessError(409,'Ο πελάτης έχει αρχειοθετηθεί.');

  const context = {db,org,user,clientId};
  let result;
  switch (action.action) {
    case 'save': result = await saveAgreement(context,action,issuance==='await-settlement'); break;
    case 'revise_pending': result=await revisePending(context,action);break;
    case 'email_installment': result=await emailInstallment(context,action);break;
    case 'activate': result = await activate(context,action); break;
    case 'change_link': result = await changeLink(context,action); break;
    case 'collect': result = await collect(context,action,issuance==='matched-deposit'); break;
    case 'allocate': result = await allocate(context,action); break;
    case 'reverse': result = await reverse(context,action); break;
  }
  await db.query(`
    INSERT INTO city_crm.financial_changes (organization_id,actor_user_id,idempotency_key,client_id,agreement_id,
      action,request_hash,before_state,after_state) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
  `, [org,user,key,clientId,result.agreementId,action.action==='save'?action.intent:action.action,hash,
    JSON.stringify(result.before??{}),JSON.stringify(result.after)]);
  return result.after;
}

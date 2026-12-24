import 'server-only';
import type {PoolClient} from 'pg';
import {financialTotalsSql,liveAllocations,installmentMarks,paymentMarks} from './city-financial-db';
import {readDocumentBanks,readDocumentSettings} from './city-financial-documents';
import type {FinancialTotals} from './city-financial-types';
import type {Party,Movement,StatementView,DirectReceipt} from './city-statement-view';
import {athensDay} from './city-live-fields';
import {CityAccessError} from './city-tenant';

export async function customerStatement(db:PoolClient,org:string,id:string):Promise<StatementView>{
  const {rows:[customer]}=await db.query<Party>(`
    SELECT c.name,coalesce(b.vat_number,'') vat,coalesce(b.billing_address,b.registry_data->>'address','') address,
      concat_ws(' ',b.registry_data->>'postcode',coalesce(c.city,b.registry_data->>'city')) city,
      coalesce(c.email,'') email,coalesce(c.phone,'') phone
    FROM city_crm.clients c LEFT JOIN city_crm.client_billing_profiles b ON b.organization_id=c.organization_id AND b.client_id=c.id
    WHERE c.organization_id=$1 AND c.id=$2 AND c.deleted_at IS NULL`,[org,id]);
  if(!customer)throw new CityAccessError(404,'Ο πελάτης δεν είναι διαθέσιμος.');
  // One snapshot for all currencies and all rows, independently of screen pagination.
  const {rows:[ledger]}=await db.query<{summary:FinancialTotals[]|null;entries:Movement[]|null;direct:DirectReceipt[]|null}>(`
    WITH live AS MATERIALIZED (${liveAllocations}), ${financialTotalsSql},
    entries AS (
      SELECT r.id,r.agreement_id,r.ordinal,coalesce(a.agreed_on,(q.issued_at AT TIME ZONE 'Europe/Athens')::date,
        (a.finalized_at AT TIME ZONE 'Europe/Athens')::date)::text AS day,
        concat_ws(' · ',a.title,nullif(r.label,''),CASE WHEN q.id IS NULL THEN 'Μελλοντική'
          WHEN EXISTS(SELECT 1 FROM city_crm.collection_holds h WHERE h.organization_id=$1 AND h.request_id=q.id AND h.restored_at IS NULL)
          THEN 'Σε αναστολή' END) AS description,
        r.currency,r.amount_cents::text AS total,coalesce(l.paid,0)::text AS paid,'0' AS credit,
        (r.amount_cents-coalesce(l.paid,0))::text AS balance,${installmentMarks} AS marks
      FROM city_crm.financial_receivables r
      JOIN city_crm.financial_agreements a ON a.organization_id=r.organization_id AND a.id=r.agreement_id
      LEFT JOIN city_crm.financial_payment_requests q ON q.organization_id=r.organization_id AND q.receivable_id=r.id
      LEFT JOIN (SELECT receivable_id,sum(amount_cents) paid FROM live GROUP BY receivable_id) l ON l.receivable_id=r.id
      WHERE r.organization_id=$1 AND r.client_id=$2 AND NOT EXISTS(
        SELECT 1 FROM city_crm.office_events e WHERE e.organization_id=$1 AND e.kind='archive' AND e.target=r.agreement_id AND e.state='hidden')
      UNION ALL
      SELECT p.id,NULL,NULL,p.received_on::text,'Πίστωση πελάτη',p.currency,'0','0',
        (p.amount_cents-coalesce(l.used,0))::text,'0',${paymentMarks}
      FROM city_crm.financial_payments p
      LEFT JOIN (SELECT payment_id,sum(amount_cents) used FROM live GROUP BY payment_id) l ON l.payment_id=p.id
      WHERE p.organization_id=$1 AND p.client_id=$2 AND p.reversed_payment_id IS NULL
        AND p.amount_cents>coalesce(l.used,0) AND NOT EXISTS(
          SELECT 1 FROM city_crm.financial_payments x WHERE x.organization_id=$1 AND x.reversed_payment_id=p.id)
    )
    SELECT (SELECT jsonb_agg(t ORDER BY currency) FROM totals t) summary,
           (SELECT jsonb_agg(to_jsonb(e)-'id'-'agreement_id'-'ordinal' ORDER BY day DESC,agreement_id,ordinal,id) FROM entries e) entries,
           (SELECT jsonb_agg(jsonb_build_object('day',received_on::text,'mark',invoice_mark,
             'cents',amount_cents::text) ORDER BY received_on DESC,invoice_mark,id)
            FROM city_crm.invoice_receipts WHERE organization_id=$1 AND client_id=$2 AND voided_at IS NULL) direct`,[org,id]);
  const {configuration:s}=await readDocumentSettings(db,org);
  const issuer={name:s.issuer,vat:s.issuerVat,address:s.issuerAddress,
    city:[s.issuerPostalCode,s.issuerCity].filter(Boolean).join(' '),
    email:s.issuerEmail||s.issuerAccountingEmail,phone:s.issuerPhone};
  const totals:FinancialTotals[]=ledger.summary??[{currency:'EUR',agreed_cents:'0',paid_cents:'0',credit_cents:'0',open_cents:'0',future_cents:'0',collected_cents:'0'}];
  const groups=await Promise.all(totals.map(async totals=>({totals,
    rows:(ledger.entries??[]).filter(row=>row.currency===totals.currency),
    banks:await readDocumentBanks(db,org,totals.currency)})));
  return {issuer,customer,today:athensDay(new Date()),groups,direct:ledger.direct??[]};
}

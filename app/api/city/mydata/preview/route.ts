import {invoiceFiles} from '@/lib/city-invoice-files';
import { archiveInfo, readArchive } from '@/lib/city-mydata-archive';
import type { NextRequest } from 'next/server';
import { after, NextResponse } from 'next/server';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { decryptMydataCredentials } from '@/lib/city-settings-crypto';
import { MydataReadError, safeMydataError } from '@/lib/mydata-read-errors';
import { calculateMydataCollectibles, matchMydataInvoices,
  uniqueBillingClients, billingVatKey, isIssuedBy, type BillingClient } from '@/lib/mydata-client-matches';
import { readInvoiceReceipts, receiptToken } from '@/lib/city-invoice-receipts';
import type { InvoiceReceipts } from '@/lib/city-receipt-amounts';

export const runtime='nodejs';
export const dynamic='force-dynamic';

const athensDate = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'});

const json=(value:unknown,status=200) =>
  NextResponse.json(value,{status,headers:{'Cache-Control':'no-store'}});

function dateParam(input:string | null):string | null {
  if (!input) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input)) throw new CityAccessError(400,'Invalid date');
  const date=new Date(input+'T00:00:00Z');
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0,10)!==input)
    throw new CityAccessError(400,'Invalid date');
  return input.slice(8,10)+'/'+input.slice(5,7)+'/'+input.slice(0,4);
}

export async function GET(req:NextRequest) {
  if (process.env.CITY_MYDATA_READ_ENABLED!=='true') return json({error:'myDATA read connector not enabled'},503);
  try {
    const userId=await getVerifiedCityUserId(req);
    if (!userId) return json({error:'Unauthorized'},401);
    const fromIso = req.nextUrl.searchParams.get('from') ?? '';
    const toIso = req.nextUrl.searchParams.get('to') ?? '';
    const from = dateParam(fromIso);
    const to = dateParam(toIso);
    const issuer = req.nextUrl.searchParams.get('issuer');
    if (issuer !== null && (!/^\d{9}$/.test(issuer) || issuer === '000000000'))
      return json({error:'Συμπλήρωσε το εννιαψήφιο ΑΦΜ εκδότη.'},400);
    if (!from || !to) return json({error:'Select from/to dates'},400);
    if (fromIso > toIso)
      return json({error:'Η ημερομηνία έναρξης πρέπει να είναι πριν ή ίδια με την ημερομηνία λήξης.'},400);
    // Verify 2FA owner/admin, then fetch the encrypted credentials for
    // this user's organization, never from a browser or environment input.
    const stored=await withCityTenant(userId,req.headers.get('x-city-organization-id'),'read',
      async (db,org) => {
        const member=await db.query(
          "SELECT role FROM city_crm.members WHERE organization_id=$1 AND auth_user_id=$2 AND role IN ('owner','admin')",
          [org,userId]
        );
        if (!member.rows.length) throw new CityAccessError(403,'Requires CITY owner/admin');
        const credentials=await db.query<{encrypted_payload:string;revision:string}>(
          "SELECT encrypted_payload,updated_at::text AS revision FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider='mydata'",
          [org]
        );
        if (!credentials.rows.length)
          throw new CityAccessError(409,'Configure myDATA credentials in Settings');
        return {organization_id:org,ciphertext:credentials.rows[0].encrypted_payload,revision:credentials.rows[0].revision};
      });
    let credentials;
    try {
      credentials=decryptMydataCredentials(stored.organization_id,stored.ciphertext);
    } catch {
      throw new MydataReadError('CITY_CREDENTIALS_UNREADABLE');
    }

    const local=await readArchive({org:stored.organization_id,actor:userId,encrypted:stored.ciphertext,revision:stored.revision},
      {from:fromIso,to:toIso,laterCredits:true},after);
    const archive=archiveInfo(local);
    const invoices=local.documents.filter(d=>d.issue_date<=toIso);
    const readClients = () => withCityTenant(userId,stored.organization_id,'read',async (db,org,role) => {
      if (role !== 'owner' && role !== 'admin') throw new CityAccessError(403,'Requires CITY owner/admin');
      const { rows } = await db.query<BillingClient>(
        'SELECT c.id,c.name,c.email,b.vat_country,b.vat_number FROM city_crm.client_billing_profiles b ' +
        'JOIN city_crm.clients c ON c.organization_id=b.organization_id AND c.id=b.client_id ' +
        'WHERE b.organization_id=$1 AND c.deleted_at IS NULL AND b.vat_country IS NOT NULL AND b.vat_number IS NOT NULL ' +
        'ORDER BY c.name,c.id',
        [org]
      );
      return rows;
    });
    if (req.nextUrl.searchParams.get('view') === 'period') {
      const status={complete:local.complete,pages:0,skipped:0,error:archive.notice||null};
      const sources={transmitted:status,received:status};
      const clients=await readClients();
      const byVat=uniqueBillingClients(clients);
      const issuer=credentials.issuerVat;
      const receipts:Record<string,InvoiceReceipts>={};
      const asOf = athensDate.format(new Date());
      const balancesComplete=local.complete;
      if (issuer && process.env.CITY_CRM_ENABLED==='true') {
        const matched = invoices.flatMap(invoice => {
          if (!isIssuedBy(invoice,issuer) || !invoice.counterpart_country || !invoice.counterpart_vat) return [];
          const client = byVat.get(billingVatKey(invoice.counterpart_country,invoice.counterpart_vat));
          return client ? [{invoice,client}] : [];
        });
        // Include later credits even when the visible period ends in the past.
        const settlementRows=local.documents.filter(invoice=>invoice.issue_date<=asOf);
        const amounts = calculateMydataCollectibles(settlementRows,issuer);
        for (const {invoice,client} of matched) {
          const amount = amounts.get(invoice.mark);
          const collectibleCents = local.verified ? amount?.collectibleCents ?? null : null;
          const token = collectibleCents && collectibleCents!=='0'
            ? receiptToken(stored.organization_id,userId,{mark:invoice.mark,clientId:client.id,
              archiveAt:local.complete?local.captured!.toISOString():null,
              country:client.vat_country,vat:client.vat_number,issuer,grossCents:collectibleCents}) : null;
          receipts[invoice.mark] = {token,entries:[],collectibleCents,
            creditCents:collectibleCents!==null ? amount?.creditCents ?? '0' : '0',
            creditMarks:local.verified ? amount?.creditMarks ?? [] : [],
            creditReview:!!amount?.review};
        }
        const marks=Object.keys(receipts);
        if (marks.length) {
          const entries=await withCityTenant(userId,stored.organization_id,'read',(db,org)=>readInvoiceReceipts(db,org,marks));
          for (const {invoice_mark,id,cents,received_on,voided,batch_id} of entries)
            receipts[invoice_mark].entries.push({id,cents,received_on,voided,batch_id});
        }
      }
      return json({
        files:issuer?await withCityTenant(userId,stored.organization_id,'read',(db,org)=>invoiceFiles(db,org,issuer,invoices)):{},
        invoices,sources,archive,crossConflicts:0,receipts,clients,balancesComplete,asOf,issuer_vat:issuer??null
      });
    }
    const sent=invoices.filter(d=>d.source==='transmitted');
    const cancellations=new Map(sent.flatMap(d=>d.cancelled_by_mark?[[d.mark,d.cancelled_by_mark] as const]:[]));
    if (issuer) {
      const {rows,filtered}=matchMydataInvoices({invoices:sent,cancellations},issuer,fromIso,toIso,await readClients());
      return json({invoices:rows,filtered,skipped_invoice_elements:0,page_count:1,complete:local.complete,archive});
    }
    return json({
      source:'AADE RequestTransmittedDocs',mode:'READ_ONLY_PREVIEW',archive,
      total_invoice_elements:sent.length,skipped_invoice_elements:0,cancellations:cancellations.size,
      has_more:sent.length>30,invoices:sent.slice(0,30)
    });
  } catch(error) {
    if (error instanceof CityAccessError) return json({error:error.message},error.status);
    // Strictly coded, redacted diagnostic: no raw error messages, XML or secrets.
    const diagnostic=safeMydataError(error);
    return json({
      error:diagnostic.message,
      code:diagnostic.code,
      aade_http_status:diagnostic.aadeHttpStatus,
      aade_business_error_code:diagnostic.aadeBusinessErrorCode,
      aade_xml_root_element:diagnostic.aadeXmlRootElement
    },diagnostic.httpStatus);
  }
}

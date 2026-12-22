import {recentTransmission} from '@/lib/city-live-fields';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { fetchMydataPage } from '@/lib/city-mydata';
import { decryptMydataCredentials } from '@/lib/city-settings-crypto';
import { MydataReadError, safeMydataError } from '@/lib/mydata-read-errors';
import { calculateMydataCollectibles, collectMydataPages, crossSourceConflicts, matchMydataInvoices, mergeMydataPeriod,
  uniqueBillingClients, billingVatKey, isBillableInvoice, isIssuedBy, type BillingClient, type MydataSource } from '@/lib/mydata-client-matches';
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
        const credentials=await db.query<{encrypted_payload:string}>(
          "SELECT encrypted_payload FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider='mydata'",
          [org]
        );
        if (!credentials.rows.length)
          throw new CityAccessError(409,'Configure myDATA credentials in Settings');
        return {organization_id:org,ciphertext:credentials.rows[0].encrypted_payload,started:new Date()};
      });
    let credentials;
    try {
      credentials=decryptMydataCredentials(stored.organization_id,stored.ciphertext);
    } catch {
      throw new MydataReadError('CITY_CREDENTIALS_UNREADABLE');
    }

    // First-party server-only outbound GET; no database mutation.
    const deadline = Date.now() + 35_000;
    const args = {organization:stored.organization_id,mark:'0',dateFrom:from,dateTo:to,deadline};
    const readClients = () => withCityTenant(userId,stored.organization_id,'read',async (db,org,role) => {
      if (role !== 'owner' && role !== 'admin') throw new CityAccessError(403,'Requires CITY owner/admin');
      const { rows } = await db.query<BillingClient>(
        'SELECT c.id,c.name,b.vat_country,b.vat_number FROM city_crm.client_billing_profiles b ' +
        'JOIN city_crm.clients c ON c.organization_id=b.organization_id AND c.id=b.client_id ' +
        'WHERE b.organization_id=$1 AND c.deleted_at IS NULL AND b.vat_country IS NOT NULL AND b.vat_number IS NOT NULL ' +
        'ORDER BY c.name,c.id',
        [org]
      );
      return rows;
    });
    const readBatch = async (source: MydataSource, query: Parameters<typeof fetchMydataPage>[0] = args) => {
      const first = await fetchMydataPage({...query,source,deadline},credentials);
      return collectMydataPages(first,continuation => fetchMydataPage({...query,source,continuation,deadline},credentials),deadline,
        {pageLimit:12,keepPartial:true});
    };
    if (req.nextUrl.searchParams.get('view') === 'period') {
      const [transmitted, received] = await Promise.allSettled([readBatch('transmitted'),readBatch('received')]);
      if (transmitted.status === 'rejected' && received.status === 'rejected') throw transmitted.reason;
      const status = (result: typeof transmitted) => result.status === 'fulfilled'
        ? {complete:result.value.complete, pages:result.value.pageCount, error:null,
            skipped:result.value.unreadableInvoices + result.value.conflicting,
            unreadable:result.value.unreadableInvoices, fields:result.value.fieldIssues,
            identical:result.value.identical, conflicting:result.value.conflicting}
        : {complete:false,pages:0,skipped:0,error:safeMydataError(result.reason).message};
      const invoices=mergeMydataPeriod({
          transmitted:transmitted.status === 'fulfilled' ? transmitted.value : undefined,
          received:received.status === 'fulfilled' ? received.value : undefined
        },fromIso,toIso);
      const sources={transmitted:status(transmitted),received:status(received)};
      const crossConflicts = transmitted.status==='fulfilled' && received.status==='fulfilled'
        ? crossSourceConflicts(transmitted.value.invoices, received.value.invoices) : 0;
      const clients=await readClients();
      const byVat=uniqueBillingClients(clients);
      const issuer=credentials.issuerVat;
      const receipts:Record<string,InvoiceReceipts>={};
      const asOf = athensDate.format(new Date());
      // A partial response from the third-party feed does not invalidate our complete sent feed.
      if(issuer && sources.transmitted.complete && !sources.transmitted.skipped && toIso>=asOf &&
         Date.parse(fromIso)<=Date.parse(asOf)-6*86400000){
        const dates=invoices.filter(d=>isIssuedBy(d,issuer)&&recentTransmission(d,asOf)).map(d=>d.issue_date).sort();
        await withCityTenant(userId,stored.organization_id,'read',(db,org)=>db.query(`
          INSERT INTO city_crm.recent_transmissions(organization_id,credentials_at,captured_at,dates)
          SELECT organization_id,updated_at,$3,$4 FROM city_crm.integration_credentials
          WHERE organization_id=$1 AND provider='mydata' AND encrypted_payload=$2
          ON CONFLICT(organization_id) DO UPDATE SET credentials_at=excluded.credentials_at,
          captured_at=excluded.captured_at,dates=excluded.dates WHERE recent_transmissions.captured_at<excluded.captured_at`,
          [org,stored.ciphertext,stored.started,JSON.stringify(dates)])).catch(()=>console.warn('CITY_BADGE_CACHE_UNAVAILABLE'));
      }
      let balancesComplete = true;
      if (issuer && process.env.CITY_CRM_ENABLED==='true') {
        const matched = invoices.flatMap(invoice => {
          if (!isIssuedBy(invoice,issuer) || !invoice.counterpart_country || !invoice.counterpart_vat) return [];
          const client = byVat.get(billingVatKey(invoice.counterpart_country,invoice.counterpart_vat));
          return client ? [{invoice,client}] : [];
        });
        let settlementRows = invoices.filter(invoice=>invoice.issue_date<=asOf);
        if (matched.some(({invoice})=>invoice.issue_date<=asOf&&isBillableInvoice(invoice))) {
          const complete = (result: typeof transmitted) => result.status==='fulfilled' &&
            result.value.complete && !result.value.conflicting && result.value.unreadableCredits===0;
          balancesComplete = !crossConflicts && [transmitted,received].every(complete);
          if (balancesComplete && toIso<asOf) {
            const nextDay = new Date(Date.parse(toIso+'T00:00:00Z')+86400000).toISOString().slice(0,10);
            const query = {organization:stored.organization_id,mark:'0',dateFrom:dateParam(nextDay)!,dateTo:dateParam(asOf)!,invoiceType:'5.1' as const};
            if (Date.now()>=deadline) balancesComplete = false;
            else {
              const [laterTransmitted,laterReceived] = await Promise.allSettled([
                readBatch('transmitted',query),readBatch('received',query)
              ]);
              const later = {
                transmitted:laterTransmitted.status==='fulfilled' ? laterTransmitted.value : undefined,
                received:laterReceived.status==='fulfilled' ? laterReceived.value : undefined
              };
              balancesComplete = [laterTransmitted,laterReceived].every(complete) &&
                !crossSourceConflicts(later.transmitted?.invoices ?? [], later.received?.invoices ?? []);
              const cancellations = new Map([
                ...(later.transmitted?.cancellations ?? []),...(later.received?.cancellations ?? [])
              ]);
              settlementRows = [
                ...settlementRows.map(row=>({...row,cancelled_by_mark:cancellations.get(row.mark) ?? row.cancelled_by_mark})),
                ...mergeMydataPeriod(later,nextDay,asOf).filter(row=>row.invoice_type==='5.1')
              ];
            }
          }
        }
        const amounts = calculateMydataCollectibles(settlementRows,issuer);
        for (const {invoice,client} of matched) {
          const amount = amounts.get(invoice.mark);
          const collectibleCents = balancesComplete ? amount?.collectibleCents ?? null : null;
          const token = collectibleCents && collectibleCents!=='0'
            ? receiptToken(stored.organization_id,userId,{mark:invoice.mark,clientId:client.id,
              country:client.vat_country,vat:client.vat_number,issuer,grossCents:collectibleCents}) : null;
          receipts[invoice.mark] = {token,entries:[],collectibleCents,
            creditCents:collectibleCents!==null ? amount?.creditCents ?? '0' : '0',
            creditMarks:balancesComplete ? amount?.creditMarks ?? [] : [],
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
        invoices,sources,crossConflicts,receipts,clients,balancesComplete,asOf,issuer_vat:issuer??null
      });
    }
    const page = await fetchMydataPage(args,credentials);
    if (issuer) {
      const batch = await collectMydataPages(page,
        continuation => fetchMydataPage({...args,continuation},credentials),deadline);
      const clients = await readClients();
      const {rows,filtered} = matchMydataInvoices(batch,issuer,fromIso,toIso,clients);
      return json({
        invoices:rows, filtered, skipped_invoice_elements:batch.excludedMalformed,
        page_count:batch.pageCount, complete:batch.complete
      });
    }
    return json({
      source:'AADE RequestTransmittedDocs',
      mode:'READ_ONLY_PREVIEW',
      total_invoice_elements:page.total_invoice_elements,
      skipped_invoice_elements:page.skipped_invoice_elements,
      cancellations:page.cancellations.length,
      has_more:page.continuation!==null,
      invoices:page.invoices.slice(0,30)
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

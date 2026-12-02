import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { fetchMydataPage } from '@/lib/city-mydata';
import { decryptMydataCredentials } from '@/lib/city-settings-crypto';
import { MydataReadError, safeMydataError } from '@/lib/mydata-read-errors';

export const runtime='nodejs';
export const dynamic='force-dynamic';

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
    const from = dateParam(req.nextUrl.searchParams.get('from'));
    const to = dateParam(req.nextUrl.searchParams.get('to'));
    if (!from || !to) return json({error:'Select from/to dates'},400);
    const start=new Date(from.slice(6)+'-'+from.slice(3,5)+'-'+from.slice(0,2));
    const end=new Date(to.slice(6)+'-'+to.slice(3,5)+'-'+to.slice(0,2));
    if (start>end || end.getTime()-start.getTime()>90*86400000)
      return json({error:'Select a range up to 90 days'},400);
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
        return {organization_id:org,ciphertext:credentials.rows[0].encrypted_payload};
      });
    let credentials;
    try {
      credentials=decryptMydataCredentials(stored.organization_id,stored.ciphertext);
    } catch {
      throw new MydataReadError('CITY_CREDENTIALS_UNREADABLE');
    }

    // First-party server-only outbound GET; no database mutation.
    const page=await fetchMydataPage({mark:'0',dateFrom:from,dateTo:to},credentials);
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

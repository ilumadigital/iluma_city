import type { NextRequest } from 'next/server';
import { after, NextResponse } from 'next/server';
import { invoiceFiles } from '@/lib/city-invoice-files';
import {clientTimeline} from '@/lib/city-financial-timeline';
import { readClientReceipts } from '@/lib/city-invoice-receipts';
import { readArchive,archiveInfo } from '@/lib/city-mydata-archive';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { decryptMydataCredentials } from '@/lib/city-settings-crypto';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { selectIssuedInvoices } from '@/lib/mydata-client-matches';
import type { ClientStatement } from '@/lib/city-client-statement';

export const runtime='nodejs';
export const dynamic='force-dynamic';

const clientIdPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const athensDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'});
const json=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'no-store'}});

export async function GET(req:NextRequest,context:{params:Promise<{id:string}>}) {
  if (process.env.CITY_CRM_ENABLED!=='true') return json({error:'Η καρτέλα πελάτη είναι ανενεργή.'},503);
  try {
    const userId=await getVerifiedCityUserId(req);
    if (!userId) return json({error:'Απαιτείται σύνδεση.'},401);
    const {id}=await context.params;
    if (!clientIdPattern.test(id)) return json({error:'Μη έγκυρος πελάτης.'},400);
    const {org,billing,encrypted,revision,receipts,city}=await withCityTenant(userId,req.headers.get('x-city-organization-id'),'read',
      async (db,org,role)=>{
        if (role!=='owner' && role!=='admin') throw new CityAccessError(403,'Απαιτείται πρόσβαση Owner/Admin.');
        const {rows:[billing]}=await db.query<{vat_country:string|null;vat_number:string|null}>(
          'SELECT b.vat_country,b.vat_number FROM city_crm.clients c LEFT JOIN city_crm.client_billing_profiles b '+
          'ON b.organization_id=c.organization_id AND b.client_id=c.id '+
          'WHERE c.organization_id=$1 AND c.id=$2 AND c.deleted_at IS NULL',[org,id]
        );
        if (!billing) throw new CityAccessError(404,'Ο πελάτης δεν είναι διαθέσιμος.');
        const {rows:[credentials]}=await db.query<{encrypted_payload:string;revision:string}>(
          "SELECT encrypted_payload,updated_at::text AS revision FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider='mydata'",[org]
        );
        const receipts=(await readClientReceipts(db,org,id)).map(({client_id:_,...receipt})=>receipt);
        return {org,billing,revision:credentials?.revision,encrypted:credentials?.encrypted_payload,receipts,city:await clientTimeline(db,org,id)};
      });
    const data:ClientStatement={
      invoices:[],receipts,city,asOf:athensDate.format(new Date()),issuerVat:null,complete:false,notice:null
    };
    const {vat_country,vat_number}=billing;
    if (!vat_country || !vat_number)
      return json({...data,notice:'Χρειάζεται καταχωρισμένο ΑΦΜ τιμολόγησης του πελάτη για την ανάκτηση παραστατικών.'});
    if (process.env.CITY_MYDATA_READ_ENABLED!=='true' || !encrypted)
      return json({...data,notice:'Η σύνδεση myDATA χρειάζεται ενεργοποίηση στις Ρυθμίσεις.'});

    let credentials;
    try {
      credentials=decryptMydataCredentials(org,encrypted);
    } catch {
      return json({...data,notice:'Τα στοιχεία σύνδεσης myDATA δεν ήταν αναγνώσιμα.'});
    }
    const issuer=credentials.issuerVat;
    if (!issuer) return json({...data,notice:'Καταχώρισε το ΑΦΜ εκδότη στις Ρυθμίσεις myDATA.'});
    const local=await readArchive({org,actor:userId,encrypted,revision},
      {from:'0001-01-01',to:data.asOf,vat:vat_number},after);
    const invoices=selectIssuedInvoices(local.documents,issuer,{vat_country,vat_number});
    const files=await withCityTenant(userId,org,'read',(db,id)=>invoiceFiles(db,id,issuer,invoices));
    const {notice,captured}=archiveInfo(local);
    const updated=captured?' Τελευταία ενημέρωση '+captured.toLocaleString('el-GR',{timeZone:'Europe/Athens'})+'.':'';
    return json({...data,invoices,files,issuerVat:issuer,complete:local.complete,notice:notice?notice+updated:null});
  } catch(error) {
    if (error instanceof CityAccessError) return json({error:error.message},error.status);
    return json({error:'Η ανάκτηση της καρτέλας απέτυχε.'},503);
  }
}

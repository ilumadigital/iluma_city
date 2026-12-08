import { NextResponse, type NextRequest } from 'next/server';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { parseWebsiteLead,readWebsiteLeadBody,saveWebsiteLead,verifyWebsiteLeadSignature } from '@/lib/city-website-leads';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const json=(value:unknown,status=200)=>NextResponse.json(value,{status,
  headers:{'Cache-Control':'no-store',...(status===429?{'Retry-After':'60'}:{})}});

export async function POST(req:NextRequest) {
  const orgId=process.env.CITY_WEBSITE_LEAD_ORG;
  const actor=process.env.CITY_WEBSITE_LEAD_ACTOR;
  const key=process.env.CITY_WEBSITE_LEAD_SECRET;
  if (process.env.CITY_CRM_ENABLED!=='true'||process.env.CITY_WEBSITE_LEAD_ENABLED!=='true'||!orgId||!actor||!key)
    return json({error:'Not found'},404);
  try {
    if (req.headers.has('origin')) return json({error:'Unauthorized'},401);
    if (req.headers.get('content-type')?.split(';',1)[0].trim()!=='application/json')
      return json({error:'JSON required'},415);
    const raw=await readWebsiteLeadBody(req);
    if (!verifyWebsiteLeadSignature(key,req.headers.get('x-city-timestamp'),req.headers.get('x-city-signature'),raw))
      return json({error:'Unauthorized'},401);
    const lead=parseWebsiteLead(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)));
    const result=await withCityTenant(actor,orgId,'write',(db,org)=>saveWebsiteLead(db,org,actor,lead));
    return json(result,result.created?201:200);
  } catch (issue) {
    if (issue instanceof CityAccessError) return json({error:issue.message},issue.status);
    if (issue instanceof SyntaxError||issue instanceof TypeError) return json({error:'Invalid JSON'},400);
    return json({error:'Service unavailable'},503);
  }
}

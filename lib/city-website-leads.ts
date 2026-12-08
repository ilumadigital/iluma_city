import 'server-only';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { CityAccessError } from './city-tenant';

export const websiteLeadPath = '/api/v1/integrations/website/leads';
const maxBody = 24000;

function optional(value: unknown, length: number, label: string) {
  if (value===undefined||value===null||value==='') return null;
  if (typeof value!=='string'||value.length>length||value.includes('\0'))
    throw new CityAccessError(400,'Invalid '+label);
  return value.trim()||null;
}

function safeUrl(value:unknown,label:string) {
  const clean=optional(value,500,label);
  if (!clean) return null;
  try {
    const url=new URL(clean);
    if (!['https:','http:'].includes(url.protocol)||url.username||url.password) throw new Error();
    // Drop query and fragment to avoid storing personal identifiers passed in URLs.
    return url.origin+url.pathname;
  } catch {
    throw new CityAccessError(400,'Invalid '+label);
  }
}

export function parseWebsiteLead(input: unknown) {
  if (!input||typeof input!=='object'||Array.isArray(input)) throw new CityAccessError(400,'Invalid JSON object');
  const raw=input as Record<string,unknown>;
  const submissionId=optional(raw.submissionId,128,'submissionId');
  if (!submissionId||!/^[A-Za-z0-9_-]{8,128}$/.test(submissionId))
    throw new CityAccessError(400,'Invalid submissionId');
  if (optional(raw.honeypot,300,'honeypot')) throw new CityAccessError(400,'Invalid submission');
  const firstName=optional(raw.firstName,80,'firstName');
  const lastName=optional(raw.lastName,80,'lastName');
  const fullName=optional(raw.fullName,160,'fullName')??([firstName,lastName].filter(Boolean).join(' ')||null);
  const companyName=optional(raw.companyName,200,'companyName');
  const email=optional(raw.email,254,'email');
  const phone=optional(raw.phone,50,'phone');
  if (email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) throw new CityAccessError(400,'Invalid email');
  if (!email&&!phone) throw new CityAccessError(400,'Provide email or phone');
  if (!companyName&&!fullName) throw new CityAccessError(400,'Provide contact or company name');
  const submittedAt=optional(raw.submittedAt,30,'submittedAt');
  if (submittedAt&&(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(submittedAt)||!Number.isFinite(Date.parse(submittedAt))))
    throw new CityAccessError(400,'Invalid submittedAt');
  if (raw.privacyAccepted!==undefined&&typeof raw.privacyAccepted!=='boolean')
    throw new CityAccessError(400,'Invalid privacyAccepted');
  return {
    submissionId, fullName, companyName, email, phone,
    city:optional(raw.city,120,'city'),
    website:safeUrl(raw.website,'website'),
    service:optional(raw.service,160,'service'),
    budget:optional(raw.budget,80,'budget'),
    projectDescription:optional(raw.projectDescription,2000,'projectDescription'),
    message:optional(raw.message,2000,'message'),
    source:optional(raw.source,100,'source')??'iluma.gr',
    landingPage:safeUrl(raw.landingPage,'landingPage'),
    referrer:safeUrl(raw.referrer,'referrer'),
    utmSource:optional(raw.utmSource,120,'utmSource'),
    utmMedium:optional(raw.utmMedium,120,'utmMedium'),
    utmCampaign:optional(raw.utmCampaign,160,'utmCampaign'),
    utmContent:optional(raw.utmContent,160,'utmContent'),
    utmTerm:optional(raw.utmTerm,160,'utmTerm'),
    submittedAt,
    privacyVersion:optional(raw.privacyVersion,80,'privacyVersion'),
    privacyAccepted:raw.privacyAccepted??null
  };
}

export function verifyWebsiteLeadSignature(key: string,timestamp: string|null,signature: string|null,body:Buffer,now=Date.now()) {
  if (!/^[a-f0-9]{64}$/i.test(key)||!timestamp||!/^\d{10}$/.test(timestamp)||
      !signature||!/^v1=[a-f0-9]{64}$/i.test(signature)||Math.abs(Math.floor(now/1000)-Number(timestamp))>300) return false;
  const expected=createHmac('sha256',Buffer.from(key,'hex'))
    .update('POST\n'+websiteLeadPath+'\n'+timestamp+'\n').update(body).digest();
  return timingSafeEqual(expected,Buffer.from(signature.slice(3),'hex'));
}

export async function readWebsiteLeadBody(req:Request) {
  const rawLength=req.headers.get('content-length');
  if (!rawLength||!/^\d{1,5}$/.test(rawLength)||Number(rawLength)>maxBody)
    throw new CityAccessError(413,'Payload too large');
  if (!req.body) throw new CityAccessError(400,'Missing payload');
  const reader=req.body.getReader();
  const buffers:Buffer[]=[];
  let size=0;
  try {
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>maxBody) {await reader.cancel();throw new CityAccessError(413,'Payload too large');}
      buffers.push(Buffer.from(value));
    }
  } finally {reader.releaseLock();}
  return Buffer.concat(buffers,size);
}

export async function saveWebsiteLead(db:PoolClient,org:string,actor:string,details:ReturnType<typeof parseWebsiteLead>) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':website-leads']);
  const hash=createHash('sha256').update(JSON.stringify(details)).digest('hex');
  const {rows:[existing]}=await db.query<{lead_id:string;payload_hash:string}>(`
    SELECT lead_id,payload_hash FROM city_crm.website_lead_submissions WHERE organization_id=$1 AND submission_id=$2
  `,[org,details.submissionId]);
  if (existing) {
    if (existing.payload_hash!==hash) throw new CityAccessError(409,'Submission ID already used');
    return {id:existing.lead_id,created:false};
  }
  const {rows:[limit]}=await db.query<{limited:boolean}>(`
    SELECT count(*)>=30 AS limited FROM city_crm.website_lead_submissions
    WHERE organization_id=$1 AND received_at>now()-interval '1 minute'
  `,[org]);
  if (limit.limited) throw new CityAccessError(429,'Too many submissions');
  const key='website-v1_'+createHash('sha256').update(details.submissionId).digest('hex');
  const {rows:[lead]}=await db.query<{id:string}>(`
    INSERT INTO city_crm.leads (organization_id,company_name,city,phone,source,idempotency_key)
    VALUES ($1,$2,$3,$4,$5,$6) RETURNING id
  `,[org,details.companyName??details.fullName,details.city,details.phone,details.source,key]);
  await db.query(`
    INSERT INTO city_crm.website_lead_submissions (organization_id,submission_id,lead_id,payload_hash,details,actor_user_id)
    VALUES ($1,$2,$3,$4,$5,$6)
  `,[org,details.submissionId,lead.id,hash,JSON.stringify(details),actor]);
  await db.query(`
    INSERT INTO city_crm.activities (organization_id,lead_id,actor_user_id,kind,note,idempotency_key)
    VALUES ($1,$2,$3,'note','Lead δημιουργήθηκε μέσω iluma.gr',$4)
  `,[org,lead.id,actor,key]);
  return {id:lead.id,created:true};
}

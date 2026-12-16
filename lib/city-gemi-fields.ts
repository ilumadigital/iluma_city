import type { VatLookupResult } from './city-vat-fields.ts';

type Rec = Record<string, unknown>;
export function record(value: unknown): Rec {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Rec : {};
}
function field(value: unknown, max = 200): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0,max) : null;
}
export function registration(value: unknown): string | null {
  const s = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : typeof value === 'string' ? value : '';
  return /^\d{1,12}$/.test(s) && !/^0+$/.test(s) ? s.padStart(12,'0') : null;
}
function first(value: unknown) { return Array.isArray(value) ? field(value[0]) : null; }
export function selectCompany(data: unknown, afm: string): { registration: string } | { status: 'not_found' | 'needs_review' } {
  const list = record(data).searchResults;
  if (!Array.isArray(list)) return {status:'needs_review'};
  const total=record(record(data).searchMetadata).totalCount;
  if ((typeof total==='number' && total>list.length) || list.length>=10) return {status:'needs_review'};
  if (!list.length) return {status:'not_found'};
  const matches = list.map(record).filter(x=>x.afm===afm && x.isBranch!==true);
  const number = matches.length===1 ? registration(matches[0].arGemi) : null;
  return number ? {registration:number} : {status:'needs_review'};
}
export function mapGemiCompany(input: unknown, afm: string, expected: string): VatLookupResult {
  const data = record(input);
  const name = field(data.coNameEl);
  const reg = registration(data.arGemi);
  if (data.afm!==afm || reg!==expected || data.isBranch===true || !name) return {status:'needs_review'};
  const street = [field(data.street,180),field(data.streetNumber,24)].filter(Boolean).join(' ');
  const city = field(data.city,120), postcode = field(data.zipCode,20);
  const activities = Array.isArray(data.activities) ? data.activities.map(record) : [];
  const main = activities.find(a=>typeof a.type==='string' && /^κύρι[αο]/i.test(a.type.trim()) && !a.dtTo);
  const activity = record(main?.activity);
  return {
    status:'found', name, registration:reg, city, postcode,
    title:first(data.coTitlesEl), latinName:first(data.coNamesEn),
    address:[street,[postcode,city].filter(Boolean).join(' ')].filter(Boolean).join(', ').slice(0,300)||null,
    legalType:field(record(data.legalType).descr), companyStatus:field(record(data.status).descr),
    incorporatedAt:field(data.incorporationDate,48),
    email:field(data.email,254), website:field(data.url,300),
    registeredActivity:[field(activity.id,32),field(activity.descr,240)].filter(Boolean).join(' – ')||null,
    verification:'official_api'
  };
}

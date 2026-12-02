import 'server-only';
import { normalizeVat, type VatIdentity, type VatLookupResult } from './city-vat-fields.ts';

const viesUrl = 'https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number';
const gemiUrl = 'https://opendata-api.businessportal.gr/api/opendata/v1/companies';
const gemiSearchLimit = 20;
type JsonRecord = Record<string, unknown>;

export function gemiKeyFor(organizationId: string): string | null {
  const configuredOrg = process.env.CITY_GEMI_ORGANIZATION_ID?.trim().toLowerCase();
  const key = process.env.CITY_GEMI_API_KEY?.trim();
  return configuredOrg === organizationId.toLowerCase() && key && key !== 'api-docs-key' ? key : null;
}

function record(input: unknown): JsonRecord {
  return input !== null && typeof input === 'object' && !Array.isArray(input) ? input as JsonRecord : {};
}

function field(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text && !/^[-–—]+$/.test(text) ? text.slice(0, maxLength) : null;
}

async function providerJson(url: string, init: RequestInit, maxBytes: number) {
  const response = await fetch(url, {
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000), ...init
  });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
    void response.body?.cancel().catch(() => {});
    return { status: response.status, data: {} as JsonRecord };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let body = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { status: response.status, data: record(JSON.parse(body + decoder.decode())) };
      bytes += value.byteLength;
      if (bytes > maxBytes) return { status: 502, data: {} as JsonRecord };
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function checkVies(identity: VatIdentity): Promise<VatLookupResult> {
  try {
    const { status, data } = await providerJson(viesUrl, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ countryCode: identity.country, vatNumber: identity.vat })
    }, 256 * 1024);
    if (status !== 200 || data.actionSucceed === false ||
        (Array.isArray(data.errorWrappers) && data.errorWrappers.length) ||
        (data.userError && data.userError !== 'VALID' && data.userError !== 'INVALID') ||
        typeof data.valid !== 'boolean') return { status: 'unavailable' };
    if ((data.userError === 'VALID' && !data.valid) || (data.userError === 'INVALID' && data.valid))
      return { status: 'needs_review' };
    const echoed = normalizeVat(data.countryCode, data.vatNumber);
    if (!echoed || echoed.country !== identity.country || echoed.vat !== identity.vat)
      return { status: 'needs_review' };
    const requestDate = field(data.requestDate, 48);
    if (!data.valid) return { status: 'invalid', requestDate };
    return {
      status: 'valid', requestDate,
      name: field(data.name, 200), address: field(data.address, 300),
      city: field(data.traderCity, 120), postcode: field(data.traderPostalCode, 20)
    };
  } catch {
    return { status: 'unavailable' };
  }
}

function registrationNumber(value: unknown): string | null {
  const number = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  return typeof number === 'string' && /^\d{1,12}$/.test(number) ? number : null;
}

function firstText(value: unknown, limit: number): string | null {
  return Array.isArray(value) ? value.map(item => field(item, limit)).find(item => item !== null) ?? null
    : field(value, limit);
}

export async function checkGemi(identity: VatIdentity, key: string): Promise<VatLookupResult> {
  if (identity.country !== 'EL') return { status: 'needs_review' };
  try {
    const init = { method: 'GET', headers: { Accept: 'application/json', api_key: key } };
    const search = new URL(gemiUrl);
    search.searchParams.set('afm', identity.vat);
    search.searchParams.set('resultsSize', String(gemiSearchLimit));
    const list = await providerJson(search.href, init, 512 * 1024);
    if (list.status === 404) return { status: 'not_found' };
    if (list.status !== 200 || !Array.isArray(list.data.searchResults)) return { status: 'unavailable' };
    const matches = list.data.searchResults.map(record)
      .filter(entry => normalizeVat('EL', entry.afm)?.vat === identity.vat);
    if (list.data.searchResults.length >= gemiSearchLimit) return { status: 'needs_review' };
    if (!list.data.searchResults.length) return { status: 'not_found' };
    if (!matches.length) return { status: 'needs_review' };
    const registrations = new Set(matches.filter(entry => entry.isBranch !== true)
      .map(entry => registrationNumber(entry.arGemi)).filter(number => number !== null));
    if (registrations.size !== 1) return { status: 'needs_review' };
    const [registration] = registrations;

    const { status, data } = await providerJson(gemiUrl + '/' + registration, init, 2 * 1024 * 1024);
    if (status !== 200) return { status: status === 404 ? 'needs_review' : 'unavailable' };
    const name = field(data.coNameEl, 200);
    if (!name || normalizeVat('EL', data.afm)?.vat !== identity.vat ||
        registrationNumber(data.arGemi) !== registration || data.isBranch !== false)
      return { status: 'needs_review' };
    const city = field(data.city, 120);
    const postcode = field(data.zipCode, 20);
    const address = [
      [field(data.street, 160), field(data.streetNumber, 25)].filter(Boolean).join(' '),
      [postcode, city].filter(Boolean).join(' ')
    ].filter(Boolean).join(', ');
    const activities = Array.isArray(data.activities) ? data.activities.map(record) : [];
    const main = activities.find(item => field(item.type, 40)?.toLocaleLowerCase('el') === 'κύρια');
    const activity = record(main?.activity);
    const activityText = [field(activity.id, 30), field(activity.descr, 180)].filter(Boolean).join(' · ');
    return {
      status: 'found', name, address: address.slice(0, 300) || null, city, postcode, registration,
      legalType: field(record(data.legalType).descr, 120),
      companyStatus: field(record(data.status).descr, 120),
      title: firstText(data.coTitlesEl, 200), latinName: firstText(data.coNamesEn, 200),
      email: field(data.email, 254), phone: field(data.phone, 60), website: field(data.url, 200),
      euid: field(data.euid, 100), incorporatedAt: field(data.incorporationDate, 32),
      registeredActivity: activityText || null
    };
  } catch {
    return { status: 'unavailable' };
  }
}

import 'server-only';
import { normalizeVat, type VatIdentity, type VatLookupResult } from './city-vat-fields.ts';

const viesUrl = 'https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number';
const bizListUrl = 'https://api.bizlist.gr/api/v1/companies/by-vat/';
type JsonRecord = Record<string, unknown>;

export function bizListKeyFor(organizationId: string): string | null {
  const configuredOrg = process.env.CITY_BIZLIST_ORGANIZATION_ID?.trim().toLowerCase();
  const key = process.env.CITY_BIZLIST_API_KEY?.trim();
  return configuredOrg === organizationId.toLowerCase() && key ? key : null;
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
      name: field(data.name, 240), address: field(data.address, 400)
    };
  } catch {
    return { status: 'unavailable' };
  }
}

export async function checkBizList(identity: VatIdentity, key: string): Promise<VatLookupResult> {
  if (identity.country !== 'EL') return { status: 'needs_review' };
  try {
    const { status, data } = await providerJson(bizListUrl + encodeURIComponent('EL' + identity.vat), {
      method: 'GET', headers: { Accept: 'application/json', 'X-API-Key': key }
    }, 2 * 1024 * 1024);
    if (status === 404) return { status: 'not_found' };
    if (status === 402) return { status: 'insufficient_credits' };
    if (status !== 200) return { status: 'unavailable' };
    const name = field(data.name, 240);
    const returned = normalizeVat('EL', data.vat);
    if (!name || returned?.vat !== identity.vat) return { status: 'needs_review' };
    const registration = typeof data.ar_gemh === 'number' && Number.isSafeInteger(data.ar_gemh)
      ? String(data.ar_gemh) : field(data.ar_gemh, 20);
    const address = [
      [field(data.street, 200), field(data.street_number, 30)].filter(Boolean).join(' '),
      [field(data.zip_code, 20), field(data.city, 120)].filter(Boolean).join(' ')
    ].filter(Boolean).join(', ');
    return {
      status: 'found', name, address: address || null,
      registration: registration && /^\d{1,15}$/.test(registration) ? registration : null,
      legalType: field(record(data.legal_type).name, 120)
    };
  } catch {
    return { status: 'unavailable' };
  }
}

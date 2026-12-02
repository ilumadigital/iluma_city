import 'server-only';

const companies = 'https://opendata-api.businessportal.gr/api/opendata/v1/companies';
const searchLimit = 20;
const maxBytes = 2 * 1024 * 1024;
type RecordData = Record<string, unknown>;

export type GemiCompany = {
  afm: string;
  registration: string;
  name: string;
  street: string | null;
  streetNumber: string | null;
  postcode: string | null;
  city: string | null;
  legalType: string | null;
  status: string | null;
};

export type GemiResult =
  | { status: 'found'; company: GemiCompany }
  | { status: 'not_found' | 'needs_review' };

export class GemiUnavailable extends Error {}

export function gemiKeyForOrganization(organizationId: string): string | null {
  const expected = process.env.CITY_GEMI_ORGANIZATION_ID?.trim().toLowerCase();
  const key = process.env.CITY_GEMI_API_KEY?.trim();
  return expected === organizationId.toLowerCase() && key ? key : null;
}

export function normalizeGemiVat(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 32) return null;
  const normalized = value.trim().toUpperCase().replace(/^((EL|GR)\s*)/, '');
  return /^\d{9}$/.test(normalized) && normalized !== '000000000' ? normalized : null;
}

function object(value: unknown): RecordData {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as RecordData : {};
}

function field(value: unknown, limit: number): string | null {
  return typeof value === 'string' ? value.trim().slice(0, limit) || null : null;
}

function registrationNumber(value: unknown): string | null {
  const number = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  return typeof number === 'string' && /^\d{1,12}$/.test(number) ? number : null;
}

async function getGemiJson(url: URL, key: string): Promise<RecordData | null> {
  try {
    const response = await fetch(url, {
      method: 'GET', cache: 'no-store', redirect: 'error',
      headers: { Accept: 'application/json', api_key: key },
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
      void response.body?.cancel().catch(() => {});
      if (response.status === 404) return null;
      throw new GemiUnavailable();
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0;
    let json = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return object(JSON.parse(json + decoder.decode()));
        bytes += value.byteLength;
        if (bytes > maxBytes) throw new GemiUnavailable();
        json += decoder.decode(value, { stream: true });
      }
    } finally {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  } catch {
    throw new GemiUnavailable();
  }
}

export async function lookupGemiCompany(vat: string, key: string): Promise<GemiResult> {
  const afm = normalizeGemiVat(vat);
  if (!afm) throw new GemiUnavailable();
  const search = new URL(companies);
  search.searchParams.set('afm', afm);
  search.searchParams.set('resultsSize', String(searchLimit));
  const data = await getGemiJson(search, key);
  if (!data) return { status: 'not_found' };
  if (!Array.isArray(data.searchResults)) throw new GemiUnavailable();
  const matching = data.searchResults.map(object).filter(entry => normalizeGemiVat(entry.afm) === afm);
  if (!matching.length) return { status: data.searchResults.length >= searchLimit ? 'needs_review' : 'not_found' };
  const registrations = new Set(matching.filter(entry => entry.isBranch !== true)
    .map(entry => registrationNumber(entry.arGemi)).filter(number => number !== null));
  if (registrations.size !== 1 || data.searchResults.length >= searchLimit) return { status: 'needs_review' };

  const [registration] = registrations;
  const detail = await getGemiJson(new URL(companies + '/' + registration), key);
  if (!detail || normalizeGemiVat(detail.afm) !== afm || detail.isBranch !== false ||
      registrationNumber(detail.arGemi) !== registration) return { status: 'needs_review' };
  const name = field(detail.coNameEl, 200);
  if (!name) return { status: 'needs_review' };
  return {
    status: 'found',
    company: {
      afm, registration, name,
      street: field(detail.street, 200), streetNumber: field(detail.streetNumber, 25),
      postcode: field(detail.zipCode, 20), city: field(detail.city, 120),
      legalType: field(object(detail.legalType).descr, 120),
      status: field(object(detail.status).descr, 120)
    }
  };
}

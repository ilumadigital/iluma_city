import 'server-only';
import { normalizeVat, type VatIdentity, type VatLookupResult } from './city-vat-fields.ts';

const viesUrl = 'https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number';
type JsonRecord = Record<string, unknown>;

function record(input: unknown): JsonRecord {
  return input !== null && typeof input === 'object' && !Array.isArray(input) ? input as JsonRecord : {};
}

function field(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text && !/^(?:[-–—]+|N\/A)$/i.test(text) ? text.slice(0, maxLength) : null;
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

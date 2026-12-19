import 'server-only';
import {splitIdentity} from './city-identity';
import { CityAccessError } from '@/lib/city-tenant';

export type ClientDetails = {
  name: string;
  trade_name: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  notes: string | null;
  backstage_reference: string | null;
};

const allowed = new Set(['name','trade_name','email','phone','city','notes','backstage_reference','version']);

export function validateClientDetails(body: Record<string, unknown>, allowVersion = false): ClientDetails {
  for (const key of Object.keys(body)) {
    if (!allowed.has(key) || (!allowVersion && key === 'version'))
      throw new CityAccessError(400, 'Unknown client field');
  }
  if (typeof body.name !== 'string' || !splitIdentity(body.name).name || body.name.trim().length > 200)
    throw new CityAccessError(400, 'Invalid client name');

  function optional(key: string, max: number): string | null {
    const raw = body[key];
    if (raw === null || raw === undefined || raw === '') return null;
    if (typeof raw !== 'string') throw new CityAccessError(400, 'Invalid ' + key);
    const value = raw.trim();
    if (value.length > max) throw new CityAccessError(400, 'Invalid ' + key);
    return value || null;
  }

  const email = optional('email',254);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new CityAccessError(400, 'Invalid client email');

  const {name,title}=splitIdentity(body.name);
  return {
    name,
    trade_name: optional('trade_name', 500) || title || null,
    email,
    phone: optional('phone',60),
    city: optional('city',120),
    notes: optional('notes',2000),
    backstage_reference: optional('backstage_reference',180)
  };
}

export function clientChangeKey(key: string | null): string {
  if (!key || !/^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$/.test(key))
    throw new CityAccessError(400, 'Invalid idempotency key');
  return key;
}

export function clientVersion(input: unknown): number {
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 1)
    throw new CityAccessError(400, 'Invalid client version');
  return input;
}

export function sameClientDetails(a: Record<string, unknown>, b: ClientDetails): boolean {
  return a.name === b.name && (a.trade_name ?? null) === b.trade_name &&
    (a.email ?? null) === b.email && (a.phone ?? null) === b.phone &&
    (a.city ?? null) === b.city && (a.notes ?? null) === b.notes &&
    (a.backstage_reference ?? null) === b.backstage_reference;
}

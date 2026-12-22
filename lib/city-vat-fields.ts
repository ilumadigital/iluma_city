export const viesCountries = [
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'EL', 'ES', 'FI', 'FR', 'HR', 'HU',
  'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK', 'XI'
] as const;
type ViesCountry = typeof viesCountries[number];

export type VatIdentity = { country: ViesCountry; vat: string };
export type VatProvider = 'vies' | 'gemi';
export type VatLookupStatus = 'valid' | 'invalid' | 'found' | 'not_found' | 'needs_review'
  | 'unavailable' | 'pending' | 'not_configured' | 'unauthorized' | 'rate_limited';
export type VatLookupResult = {
  status: VatLookupStatus;
  name?: string | null;
  address?: string | null;
  registration?: string | null;
  legalType?: string | null;
  requestDate?: string | null;
  city?: string | null;
  postcode?: string | null;
  email?: string | null;
  phone?: string | null;
  website?: string | null;
  title?: string | null;
  latinName?: string | null;
  companyStatus?: string | null;
  euid?: string | null;
  incorporatedAt?: string | null;
  registeredActivity?: string | null;
  sourceUrl?: string;
  verification?: 'publicity_copy' | 'official_api';
};
export type RegistryLookup = { identity: VatIdentity; source: VatProvider; result: VatLookupResult };

export function registryMiss(lookup: RegistryLookup) {
  return (lookup.source === 'gemi' && lookup.result.status === 'not_found') ||
    (lookup.source === 'vies' && lookup.result.status === 'invalid');
}

export function canImportRegistry(lookup: RegistryLookup): boolean {
  return lookup.source === 'gemi' ? lookup.identity.country === 'EL' && lookup.result.verification === 'official_api' && lookup.result.status === 'found' : lookup.result.status === 'valid';
}

export function normalizeVat(countryInput: unknown, value: unknown): VatIdentity | null {
  if (typeof countryInput !== 'string' || typeof value !== 'string' || value.length > 32) return null;
  const code = countryInput.trim().toUpperCase();
  const country = (code === 'GR' ? 'EL' : code) as ViesCountry;
  if (!viesCountries.includes(country)) return null;
  let vat = value.toUpperCase().replace(/\s/g, '');
  if (vat.startsWith(country) || (country === 'EL' && vat.startsWith('GR'))) vat = vat.slice(2);
  if (!/^[A-Z0-9]{2,14}$/.test(vat) || /^0+$/.test(vat) ||
      (country === 'EL' && !/^\d{9}$/.test(vat))) return null;
  return { country, vat };
}


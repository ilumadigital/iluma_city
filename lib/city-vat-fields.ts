export const viesCountries = [
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'EL', 'ES', 'FI', 'FR', 'HR', 'HU',
  'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK', 'XI'
] as const;
type ViesCountry = typeof viesCountries[number];

export type VatIdentity = { country: ViesCountry; vat: string };
export type VatProvider = 'vies' | 'bizlist';
export type VatLookupStatus = 'valid' | 'invalid' | 'found' | 'not_found' | 'needs_review'
  | 'unavailable' | 'insufficient_credits' | 'pending';
export type VatLookupResult = {
  status: VatLookupStatus;
  name?: string | null;
  address?: string | null;
  registration?: string | null;
  legalType?: string | null;
  requestDate?: string | null;
};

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

export function compareVatField(a: string | null | undefined, b: string | null | undefined) {
  if (!a || !b) return 'unavailable';
  const normalize = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '')
    .toUpperCase().replace(/[^\p{L}\p{N}]+/gu, '');
  return normalize(a) === normalize(b) ? 'matches' : 'different';
}

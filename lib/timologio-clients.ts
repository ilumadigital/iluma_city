import {splitIdentity} from './city-identity.ts';
export const MAX_TIMOLOGIO_CLIENTS = 1000;

export type TimologioClient = {
  code: string;
  name: string;
  trade_name?: string;
  city: string | null;
  address: string | null;
  vatCountry: string | null;
  vatNumber: string | null;
};

const headers = {
  code: ['κωδικος', 'κωδικος πελατη'],
  type: ['τυπος πελατη', 'τυπος'],
  name: ['επωνυμια', 'επωνυμια πελατη', 'ονοματεπωνυμο'],
  vatNumber: ['αφμ', 'αφμ πελατη'],
  country: ['χωρα', 'κωδικος χωρας'],
  address: ['διευθυνση'],
  city: ['πολη']
};
type Column = keyof typeof headers;

export function normalizedName(value: string): string {
  return value.trim().normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('el-GR')
    .replace(/ς/g, 'σ').replace(/\s+/g, ' ');
}

function headerName(value: unknown): string {
  return typeof value === 'string' ? normalizedName(value).replace(/[.]/g, '') : '';
}

function text(value: unknown): string {
  if (typeof value === 'string') return value.trim().normalize('NFC');
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  return '';
}

function optional(value: unknown): string | null {
  const parsed = text(value);
  return parsed && !/^[-–—]+$/.test(parsed) ? parsed : null;
}

export function readTimologioRows(sheet: unknown[][]): unknown[][] {
  let columns: Record<Column, number> | undefined;
  const records = sheet.slice(0, 15);
  const headerRow = records.findIndex(row => {
    const labels = row.map(headerName);
    columns = Object.fromEntries(Object.entries(headers)
      .map(([key, choices]) => [key, labels.findIndex(label => choices.map(headerName).includes(label))])) as Record<Column, number>;
    return columns.code >= 0 && columns.name >= 0 && columns.vatNumber >= 0;
  });
  if (headerRow < 0 || !columns) throw new Error('TIMOLOGIO_HEADERS');
  const mapping = columns;
  const rows = sheet.slice(headerRow + 1).flatMap((cells, offset) => {
    const values = [mapping.code, mapping.name, mapping.type, mapping.vatNumber,
      mapping.country, mapping.address, mapping.city].map(column => cells[column] ?? null);
    if (values.every(value => !optional(value))) return [];
    return [[headerRow + offset + 2, ...values]];
  });
  if (!rows.length || rows.length > MAX_TIMOLOGIO_CLIENTS) throw new Error('TIMOLOGIO_ROW_COUNT');
  return rows;
}

function greekVat(value: string | null, cell: unknown): string | null {
  if (!value) return null;
  const number = value.replace(/^(EL|GR)/, '');
  return typeof cell === 'number' && /^\d{1,8}$/.test(number) ? number.padStart(9, '0') : number;
}

export function normalizeTimologioClient(row: unknown): TimologioClient | null {
  if (!Array.isArray(row) || row.length !== 8) return null;
  const [, codeCell, nameCell, type, vatCell, countryCell, addressCell, cityCell] = row as unknown[];
  const code = text(codeCell);
  const {name,title} = splitIdentity(typeof nameCell === 'string' ? text(nameCell) : '');
  const city = optional(cityCell);
  const address = optional(addressCell);
  const country = normalizedName(text(countryCell));
  const domestic = normalizedName(text(type)).startsWith('ημεδαπη');
  let vatCountry = domestic ? 'GR' : null;
  if (country) {
    const iso = ['el', 'ελλαδα', 'greece'].includes(country) ? 'GR' : country.toUpperCase();
    if (!/^[A-Z]{2}$/.test(iso) || (domestic && iso !== 'GR')) return null;
    vatCountry = iso;
  }
  const rawVat = optional(vatCell)?.toUpperCase().replace(/[\s.-]/g, '') ?? null;
  const vatNumber = vatCountry === 'GR' ? greekVat(rawVat, vatCell)
    : vatCountry && rawVat?.startsWith(vatCountry) ? rawVat.slice(2) : rawVat;
  if (!/^[\p{L}\p{N}_-]{1,64}$/u.test(code) || !name || name.length > 200 || title.length > 500 || title.includes('\0') ||
      [name, city, address].some(value => value?.includes('\0')) ||
      (city && city.length > 120) || (address && address.length > 300) ||
      (rawVat && !vatNumber) ||
      (vatNumber && (!/^[A-Z0-9]{2,32}$/.test(vatNumber) || /^0+$/.test(vatNumber))) ||
      (vatCountry === 'GR' && vatNumber && !/^\d{9}$/.test(vatNumber))) return null;
  return { code, name, ...(title ? {trade_name:title} : {}), city, address, vatCountry, vatNumber };
}

export type ExistingBillingClient = {
  id: string;
  name: string;
  city: string | null;
  archived: boolean;
  code: string | null;
  vatCountry: string | null;
  vatNumber: string | null;
};

type Status = 'new' | 'link' | 'existing' | 'review' | 'invalid';
export type TimologioPlanRow = {
  row: number;
  client: TimologioClient | null;
  status: Status;
  match?: { id: string; name: string; city: string | null };
};

function taxKey(client: { vatCountry: string | null; vatNumber: string | null }): string | null {
  return client.vatCountry && client.vatNumber ? client.vatCountry + ':' + client.vatNumber : null;
}

function countKeys(keys: (string | null)[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const key of keys) {
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function planTimologioImport(raw: unknown[][], existing: ExistingBillingClient[]): TimologioPlanRow[] {
  const entries = raw.map(normalizeTimologioClient);
  const codes = countKeys(entries.map(client => client?.code ?? null));
  const taxes = countKeys(entries.map(client => client ? taxKey(client) : null));
  const names = countKeys(entries.map(client => client && normalizedName(client.name)));
  const byCode = new Map(existing.filter(client => client.code).map(client => [client.code, client]));
  const byTax = new Map(existing.flatMap(client => {
    const key = taxKey(client);
    return key ? [[key, client] as const] : [];
  }));
  const byName = Map.groupBy(existing, client => normalizedName(client.name));

  return entries.map((client, row) => {
    if (!client) return { row, client, status: 'invalid' };
    const key = taxKey(client);
    const exact = byCode.get(client.code);
    if ((codes.get(client.code) ?? 0) > 1 || (key && (taxes.get(key) ?? 0) > 1))
      return { row, client, status: 'review' };
    if (exact) {
      const safe = !exact.archived && exact.vatNumber === client.vatNumber && exact.vatCountry === client.vatCountry;
      return { row, client, status: safe ? 'existing' : 'review' };
    }
    if (key && byTax.has(key)) return { row, client, status: 'review' };
    const name = normalizedName(client.name);
    const matches = byName.get(name) ?? [];
    if (!matches.length) return { row, client, status: 'new' };
    const [match] = matches;
    if (matches.length !== 1 || match.archived || match.code || (names.get(name) ?? 0) > 1)
      return { row, client, status: 'review' };
    return { row, client, status: 'link', match: { id: match.id, name: match.name, city: match.city } };
  });
}

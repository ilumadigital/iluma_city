import { mobile, encoding, compactGreek } from './city-bulker.ts';
export type Channel = 'sms' | 'email';
export type Audience = 'clients' | 'leads' | 'all' | 'single';
export type Person = {
  source: 'lead' | 'client';
  id: string;
  name: string;
  company: string;
  phone: string | null;
  email: string | null;
};
export type Draft = {
  channel: Channel;
  audience: Audience;
  subject: string;
  body: string;
  source?: Person['source'];
  id?: string;
  address?: string;
  compact?: boolean;
};
export type Sample = { name: string; address: string; subject: string; body: string; parts: number };
export type Preview = {
  count: number;
  skipped: number;
  duplicates: number;
  blocked: number;
  parts: number;
  sample: Sample[];
  html?: string[];
  digest: string;
  issue: string;
};
export type Report = {
  id: string;
  channel: Channel;
  audience: Audience;
  created_at: string;
  total: number;
  accepted: number;
  pending: number;
  failed: number;
  unknown: number;
  skipped: number;
  reason?: string;
};
export const missed =
  '{name}, σας καλέσαμε από την ILUMA Digital Agency αλλά δεν ήταν δυνατή η επικοινωνία μας. Θα θέλαμε να δούμε πως μπορούμε να εξυπηρετήσουμε.';
export const missedText = {
  sms: missed + ' 2110086295 - iluma.gr',
  email: missed + ' Στείλτε μας το αίτημά σας στο sales@iluma.gr',
};
export const missedChannel = (phone: string | null) =>
  /^3069\d{8}$/.test(mobile(phone ?? '') ?? '') ? 'sms' : 'email';
export function address(channel: Channel, value?: string | null) {
  const s = value?.trim() ?? '';
  if (channel === 'sms') return mobile(s);
  return s.length <= 254 && /^[^\s@,;:<>()[\]"\\]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(s) ? s.toLowerCase() : null;
}
export function expand(value: string, person: Person) {
  return value.replace(/\{(company|name|όνομα|email|phone)\}/giu, (_, key: string) => {
    switch (key.toLowerCase()) {
      case 'company':
        return person.company;
      case 'email':
        return person.email ?? '';
      case 'phone':
        return person.phone ?? '';
      default:
        return person.name || person.company;
    }
  });
}
export function personalized(d: Draft, person: Person) {
  const subject =
    d.channel === 'sms'
      ? ''
      : expand(d.subject, person)
          .replace(/[\r\n]+/g, ' ')
          .trim();
  const text = expand(d.body, person).trim();
  const body = d.channel === 'sms' && d.compact ? compactGreek(text) : text;
  return { subject, body, parts: d.channel === 'sms' ? encoding(body).parts : 0 };
}

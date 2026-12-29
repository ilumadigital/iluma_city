import { isReceiptDate } from './city-receipt-amounts.ts';

// Calendar days and local appointment times are not instants. Never shift them
// through the browser's timezone or let Date.parse guess the order of the parts.
export function cityDate(iso: string) {
  return iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
}

export function cityLocalDateTime(iso: string) {
  return cityDate(iso) + ' ' + iso.slice(11, 16);
}

const date = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Athens', day: '2-digit', month: '2-digit', year: 'numeric',
});
const time = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Athens', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const seconds = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Athens', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export function cityDayAt(instant: string | Date) {
  const at = new Date(instant);
  return Number.isFinite(at.getTime()) ? date.format(at) : '—';
}

export function cityTimestamp(instant: string | Date, withSeconds = false) {
  const at = new Date(instant);
  if (!Number.isFinite(at.getTime())) return '—';
  return date.format(at) + ' ' + (withSeconds ? seconds : time).format(at);
}

export function parseCityDate(text: string, withTime = false): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})(?: ([01]\d|2[0-3]):([0-5]\d))?$/.exec(text);
  if (!match || Boolean(match[4]) !== withTime) return null;
  const day = match[3] + '-' + match[2] + '-' + match[1];
  if (!isReceiptDate(day)) return null;
  return withTime ? day + 'T' + match[4] + ':' + match[5] : day;
}

// Add separators only while appending digits, so manual corrections and
// backspacing across a slash work without moving the caret.
export function maskCityDate(text: string, withTime = false) {
  if (!/^[\d/: ]*\d$/.test(text)) return text;
  const separators: Record<number, string> = withTime
    ? { 2: '/', 5: '/', 10: ' ', 13: ':' }
    : { 2: '/', 5: '/' };
  let masked = '';
  for (const char of text) {
    const separator = separators[masked.length];
    if (separator && char !== separator) masked += separator;
    if (!/\d/.test(char) && char !== separator) return text;
    masked += char;
  }
  return masked;
}

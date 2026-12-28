import { leadEmail, leadPhoneNumber } from './city-lead-contact.ts';
import { address } from './city-message-fields.ts';

export type LeadContactFields = {
  company_name: string;
  phone: string | null;
  email: string | null;
  website_details: { fullName?: unknown; email?: unknown } | null;
};

function nameText(value: unknown) {
  return typeof value === 'string' ? value.replace(/[\s\x00-\x1f\x7f-\x9f]+/g, ' ').trim() : '';
}

function escapeText(value: string) {
  return value.replace(/[\\;,]/g, '\\$&');
}

// Each physical line fits in 75 octets, including the continuation space.
function fold(line: string) {
  let result = '', size = 0;
  for (const char of line) {
    const bytes = Buffer.byteLength(char);
    if (size + bytes > 75) {
      result += '\r\n ';
      size = 1;
    }
    result += char;
    size += bytes;
  }
  return result;
}

export function leadVCard(lead: LeadContactFields) {
  const person = nameText(lead.website_details?.fullName);
  const name = person || nameText(lead.company_name);
  // The form stores a single full name. Keep a company fallback intact.
  const split = person.lastIndexOf(' ');
  const family = split < 0 ? '' : name.slice(split + 1);
  const given = split < 0 ? name : name.slice(0, split);
  const phone = leadPhoneNumber(lead.phone);
  const email = address('email', leadEmail(lead));
  const lines = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'N:' + escapeText(family) + ';' + escapeText(given) + ';;;',
    'FN:' + escapeText(name),
    'ORG:ILUMA CRM LEAD',
  ];
  if (phone) lines.push((phone.startsWith('+3069') ? 'TEL;TYPE=CELL:' : 'TEL;TYPE=VOICE:') + phone);
  if (email) lines.push('EMAIL;TYPE=INTERNET:' + escapeText(email));
  lines.push('END:VCARD');
  return lines.map(fold).join('\r\n') + '\r\n';
}

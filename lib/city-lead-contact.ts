export const firstContactEmail = {
  subject: 'Το αίτημά σας στην ILUMA Digital Agency',
  body: [
    'Γεια σας {name},',
    'Ευχαριστούμε που επικοινωνήσατε με την ILUMA Digital Agency. Θα θέλαμε να μάθουμε περισσότερα για το έργο σας και να συζητήσουμε πώς μπορούμε να σας βοηθήσουμε.',
    'Ποια ημέρα και ώρα σας εξυπηρετεί για μια σύντομη κλήση; Μπορείτε να μας απαντήσετε απευθείας σε αυτό το email.',
  ].join('\n\n'),
};

export function leadEmail(lead: { website_details?: Record<string, unknown> | null; email?: string | null }) {
  const submitted = lead.website_details?.email;
  return (typeof submitted === 'string' && submitted.trim()) || lead.email?.trim() || '';
}

export function leadPhoneNumber(raw?: string | null) {
  const input = raw?.replace(/[\s().-]/g, '') ?? '';
  const international = /^(\+|00)/.test(input);
  const number = input.replace(/^(\+|00)/, '');
  if (!international && /^(?:2\d{2}|50\d|68[5-9]|69\d|70\d|80[01])\d{7}$/.test(number)) {
    return '+30' + number;
  }
  if (/^30[2-9]\d{9}$/.test(number)) return '+' + number;
  // Keep other local numbers for contacts without guessing their country.
  if (!international) return /^\d{6,15}$/.test(number) ? number : null;
  if (number.startsWith('30') || !/^[1-9]\d{7,14}$/.test(number)) return null;
  return '+' + number;
}

export function leadCall(raw?: string | null) {
  const phone = leadPhoneNumber(raw);
  if (!phone?.startsWith('+')) return null;
  return phone.startsWith('+30')
    ? { kind: 'tel', href: 'tel:' + phone } as const
    : { kind: 'whatsapp', href: 'https://wa.me/' + phone.slice(1) } as const;
}

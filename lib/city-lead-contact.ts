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

export function leadCall(raw?: string | null) {
  const input = raw?.replace(/[\s().-]/g, '') ?? '';
  const international = /^(\+|00)/.test(input);
  const number = input.replace(/^(\+|00)/, '');
  if (!international && /^(?:2\d{2}|50\d|68[5-9]|69\d|70\d|80[01])\d{7}$/.test(number)) {
    return { kind: 'tel', href: 'tel:+30' + number } as const;
  }
  if (/^30[2-9]\d{9}$/.test(number)) {
    return { kind: 'tel', href: 'tel:+' + number } as const;
  }
  // An unprefixed local number abroad doesn't tell us its country code.
  if (!international || number.startsWith('30') || !/^[1-9]\d{7,14}$/.test(number)) return null;
  return { kind: 'whatsapp', href: 'https://wa.me/' + number } as const;
}

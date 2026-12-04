import { normalizeVat, type RegistryLookup, type VatIdentity } from './city-vat-fields.ts';

export const gemiPublicityUrl = 'https://publicity.businessportal.gr/';
export const gemiProfileTextLimit = 12_000;

const labels = {
  registration: 'Αριθμός ΓΕΜΗ',
  euid: 'EUID',
  title: 'Διακριτικοί Τίτλοι',
  latinName: 'Επωνυμία με λατινικούς χαρακτήρες',
  vat: 'ΑΦΜ',
  incorporatedAt: 'Ημ/νία Σύστασης',
  legalType: 'Νομική Μορφή',
  companyStatus: 'Κατάσταση',
  address: 'Διεύθυνση',
  website: 'Ιστοσελίδα',
  email: 'E-mail',
  phone: 'Τηλέφωνο',
};
const sectionLabels = new Set([
  ...Object.values(labels), 'e-shop', 'Εκτυπώσιμη μορφή', 'Αποθήκευση πληροφοριών επικοινωνίας',
  'Ιστορικό Διακριτικών Τίτλων', 'Στοιχεία Επικοινωνίας', 'Ιστορικό Νομικής Μορφής', 'Ιστορικό Κατάστασης',
  'Αρμόδια Τοπική Υπηρεσία Γ.Ε.ΜΗ.', 'Στοιχεία Κεφαλαίου', 'Δραστηριότητα/Σκοπός', 'Διοίκηση',
]);

function companyUrl(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > 200) return null;
  const match = /^https:\/\/publicity\.businessportal\.gr\/company\/(\d{1,12})\/?$/.exec(raw.trim());
  if (!match || /^0+$/.test(match[1])) return null;
  return { href: gemiPublicityUrl + 'company/' + match[1], registration: match[1].padStart(12, '0') };
}

export function readGemiProfile(identity: VatIdentity, url: unknown, copied: unknown):
  { lookup: RegistryLookup } | { code: 'INVALID_GEMI_URL' | 'INVALID_GEMI_PROFILE' | 'GEMI_VAT_MISMATCH' } {
  const company = companyUrl(url);
  if (!company) return { code: 'INVALID_GEMI_URL' };
  if (typeof copied !== 'string' || copied.length > gemiProfileTextLimit || identity.country !== 'EL')
    return { code: 'INVALID_GEMI_PROFILE' };

  const lines = copied.normalize('NFC').split(/[\r\n\t]+/)
    .map(line => line.replace(/\s+/gu, ' ').trim()).filter(Boolean);
  const registrationIndex = lines.indexOf(labels.registration);
  const basicEnd = lines.findIndex((line, index) => index > registrationIndex &&
    (line === 'Εκτυπώσιμη μορφή' || line === 'Στοιχεία Επικοινωνίας' || line === 'Ιστορικό Διακριτικών Τίτλων'));
  const basics = lines.slice(Math.max(registrationIndex, 0), basicEnd === -1 ? lines.length : basicEnd);
  const values = (label: string): string[] => {
    const start = basics.indexOf(label);
    if (start === -1) return [];
    const values: string[] = [];
    for (let index = start + 1; index < basics.length && !sectionLabels.has(basics[index]); index++)
      values.push(basics[index]);
    return values;
  };
  const field = (value: string | undefined, max: number) =>
    value && value.length <= max && !/^(?:[-–—]+|\(Δεν βρέθηκε κάποιο στοιχείο\))$/u.test(value) ? value : undefined;

  const name = field(lines[registrationIndex - 1], 200);
  const registration = lines[registrationIndex + 1];
  if (!name || sectionLabels.has(name) || !/^\d{1,12}$/.test(registration ?? '') ||
      registration.padStart(12, '0') !== company.registration ||
      lines.lastIndexOf(labels.registration) !== registrationIndex ||
      lines.indexOf(labels.vat) < registrationIndex || lines.indexOf(labels.vat) !== lines.lastIndexOf(labels.vat))
    return { code: 'INVALID_GEMI_PROFILE' };
  const vat = normalizeVat('EL', values(labels.vat)[0]);
  if (!vat || vat.vat !== identity.vat) return { code: 'GEMI_VAT_MISMATCH' };

  const address = field(values(labels.address)[0], 300);
  const addressParts = address?.match(/,\s*([^,]+?),\s*(\d{5})$/u);
  const contactIndex = lines.indexOf('Στοιχεία Επικοινωνίας');
  const contactEnd = lines.indexOf('Ιστορικό Νομικής Μορφής', contactIndex + 1);
  const contacts = contactIndex >= 0 ? lines.slice(contactIndex + 1, contactEnd === -1 ? lines.length : contactEnd) : [];
  const contactField = (label: string, max: number) => {
    const index = contacts.indexOf(label);
    return index >= 0 ? field(contacts[index + 1], max) : undefined;
  };
  const email = contactField(labels.email, 254);
  const phone = contactField(labels.phone, 60);
  const [companyStatus, statusSince] = values(labels.companyStatus);
  const euid = field(values(labels.euid)[0], 100);

  return { lookup: { identity, source: 'gemi', result: {
    status: 'found', name, registration: company.registration, address,
    city: field(addressParts?.[1].split(' / ')[0], 120), postcode: addressParts?.[2],
    title: field(values(labels.title).find(title => !title.includes('απόδοση με Λατινικούς χαρακτήρες')), 200),
    latinName: field(values(labels.latinName)[0], 200),
    incorporatedAt: field(values(labels.incorporatedAt)[0], 32),
    legalType: field(values(labels.legalType)[0], 120),
    companyStatus: field(statusSince?.startsWith('από ') ? companyStatus + ' ' + statusSince : companyStatus, 120),
    website: field(values(labels.website)[0], 200),
    euid: euid === 'ELGEMI.' + company.registration ? euid : undefined,
    email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) ? email : undefined,
    phone: phone && /^[+\d ()./-]{5,60}$/u.test(phone) ? phone : undefined,
    sourceUrl: company.href, verification: 'publicity_copy'
  } } };
}

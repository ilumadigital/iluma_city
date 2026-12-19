import assert from 'node:assert/strict';
import { readTimologioRows, planTimologioImport, normalizeTimologioClient } from '../lib/timologio-clients.ts';

const sheet = [
  ['Πελάτες'],
  ['#', 'Κωδικός', 'Τύπος Πελάτη', 'Α.Φ.Μ.', 'Επωνυμία', 'Διεύθυνση', 'Πόλη'],
  [1, '007', 'Ημεδαπή επιχείρηση', 12340000, 'Δοκιμή Δέλτα', 'Δείγμα 1', 'Αθήνα'],
  [2, 8, 'Επιχείρηση εγκατεστημένη σε άλλο Κράτος Μέλος', 'ab 123450', 'Demo Foreign', null, 'Paris'],
  [3, 9, 'Ιδιώτης', '—', 'Δοκιμή Ιδιώτη', null, null],
  [4, 10, 'Ημεδαπή επιχείρηση', 'oops', 'Δοκιμή Λάθους', null, null]
];
const raw = readTimologioRows(sheet);
for (const delimiter of ['||','//']) {
  const pasted=[...raw[0]];
  pasted[2]='Δοκιμή Δέλτα '+delimiter+' Διακριτικός τίτλος';
  const parsed=normalizeTimologioClient(pasted);
  assert.equal(parsed.name,'Δοκιμή Δέλτα');
  assert.equal(parsed.trade_name,'Διακριτικός τίτλος');
  pasted[2]=delimiter+' Τίτλος';
  assert.equal(normalizeTimologioClient(pasted),null);
}
assert.deepEqual(normalizeTimologioClient(raw[0]), {
  code: '007', name: 'Δοκιμή Δέλτα', city: 'Αθήνα', address: 'Δείγμα 1',
  vatCountry: 'GR', vatNumber: '012340000'
});
assert.equal(normalizeTimologioClient(raw[1]).vatCountry, null);
assert.equal(normalizeTimologioClient(raw[1]).vatNumber, 'AB123450');
assert.equal(normalizeTimologioClient(raw[2]).vatNumber, null);
assert.equal(normalizeTimologioClient(raw[3]), null);

// Exact timologio export headings reported by ILUMA, with synthetic customer data.
const currentExport = [
  ['Πελάτες', null, null, null, null, null],
  ['#', 'Κωδικός Πελάτη', 'Τύπος Πελάτη', 'ΑΦΜ Πελάτη', 'Επωνυμία', 'Διεύθυνση'],
  [1, '007', 'Ημεδαπή επιχείρηση', '012340000', 'Δοκιμή Δέλτα', 'Δείγμα 1']
];
const currentRows = readTimologioRows(currentExport);
assert.equal(currentRows[0][0], 3);
assert.deepEqual(normalizeTimologioClient(currentRows[0]), {
  code: '007', name: 'Δοκιμή Δέλτα', city: null, address: 'Δείγμα 1',
  vatCountry: 'GR', vatNumber: '012340000'
});

assert.throws(() => readTimologioRows([['ΜΑΡΚ', 'Καθαρή αξία'], ['123', 30]]), /TIMOLOGIO_HEADERS/);
assert.throws(() => readTimologioRows([sheet[1]]), /TIMOLOGIO_ROW_COUNT/);
const noProfile = { id: 'existing', name: 'ΔΟΚΙΜΗ  ΔΕΛΤΑ', city: 'Αθήνα', archived: false,
  code: null, vatCountry: null, vatNumber: null };
const linked = { ...noProfile, code: '007', vatCountry: 'GR', vatNumber: '012340000' };
const statuses = (rows, clients = []) => planTimologioImport(rows, clients).map(row => row.status);
assert.deepEqual(statuses(raw), ['new', 'new', 'new', 'invalid']);
assert.deepEqual(statuses(raw, [noProfile]), ['link', 'new', 'new', 'invalid']);
assert.deepEqual(statuses(raw, [linked]), ['existing', 'new', 'new', 'invalid']);
assert.equal(statuses(raw, [{ ...linked, archived: true }])[0], 'review');
assert.equal(statuses(raw, [{ ...noProfile }, { ...noProfile, id: 'duplicate' }])[0], 'review');
assert.equal(statuses(raw, [{ ...linked, code: 'another-code', name: 'Other name' }])[0], 'review');
assert.equal(statuses(raw, [{ ...linked, vatNumber: '012345678' }])[0], 'review');
assert.deepEqual(statuses([raw[0], raw[0]]), ['review', 'review']);
assert.equal(statuses([raw[0], raw[0].map((cell, index) => index === 1 ? 'other-code' : cell)])[0], 'review');
console.log('PASS: Timologio Excel columns, leading zero, foreign VAT, repeat runs and matching conflicts');

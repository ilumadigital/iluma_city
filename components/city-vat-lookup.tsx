'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { normalizeVat, viesCountries, type RegistryLookup, type VatLookupResult } from '@/lib/city-vat-fields';

type Reply = RegistryLookup & { cached: boolean; requestedAt: string; approvalId: string | null };
const regions = new Intl.DisplayNames('el', { type: 'region' });
const resultLabel = {
  valid: 'Ενεργό για ενδοκοινοτικές συναλλαγές',
  invalid: 'Δεν βρέθηκε ενεργή εγγραφή VIES για ενδοκοινοτικές συναλλαγές',
  found: 'Βρέθηκαν εταιρικά στοιχεία',
  not_found: 'Η υπηρεσία δεν βρήκε επιχείρηση με αυτό το ΑΦΜ',
  needs_review: 'Η απάντηση χρειάζεται χειροκίνητο έλεγχο',
  unavailable: 'Η υπηρεσία δεν ολοκλήρωσε τον έλεγχο',
  pending: 'Υπάρχει ήδη έλεγχος σε εξέλιξη'
};

export function CityRegistryDetails({ result }: { result: VatLookupResult }) {
  const fields = [
    ['Επωνυμία', result.name], ['Διακριτικός τίτλος', result.title], ['Λατινική επωνυμία', result.latinName],
    ['Αριθμός ΓΕΜΗ', result.registration], ['EUID', result.euid], ['Έδρα', result.address],
    ['Πόλη', result.city], ['Τ.Κ.', result.postcode], ['Νομική μορφή', result.legalType],
    ['Κατάσταση επιχείρησης', result.companyStatus], ['Ημερομηνία σύστασης', result.incorporatedAt],
    ['Κύριος ΚΑΔ', result.registeredActivity], ['Email', result.email], ['Τηλέφωνο', result.phone], ['Ιστότοπος', result.website]
  ].filter(([, value]) => value);
  return <dl>{fields.map(([label, value]) => <div key={label}>
    <dt><b>{label}</b></dt><dd>{value}</dd>
  </div>)}</dl>;
}

export function CityVatLookup({ initialCountry, initialVat, gemiEnabled, onClose, onImported }: {
  initialCountry: string; initialVat: string; gemiEnabled: boolean;
  onClose: () => void; onImported: (message: string) => void;
}) {
  const [country, setCountry] = useState(initialCountry === 'GR' ? 'EL' : initialCountry);
  const [vat, setVat] = useState(initialVat);
  const [reply, setReply] = useState<Reply | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const section = useRef<HTMLElement>(null);
  const identity = normalizeVat(country, vat);
  useEffect(() => {
    section.current?.scrollIntoView({ block: 'nearest' });
    section.current?.focus({ preventScroll: true });
  }, []);

  function clearPreview() { setReply(null); setName(''); setError(''); }

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !identity) return;
    setBusy(true); clearPreview();
    try {
      const response = await fetch('/api/city/clients/vat-lookup', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ country, vat })
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.code === 'GEMI_NOT_CONFIGURED' ? 'Η αναζήτηση ελληνικού ΑΦΜ χρειάζεται κλειδί API ΓΕΜΗ.'
          : 'Η αναζήτηση δεν ολοκληρώθηκε.');
        return;
      }
      setReply(data as Reply);
    } catch { setError('Η σύνδεση με το CITY δεν ολοκληρώθηκε.'); }
    finally { setBusy(false); }
  }

  async function importApproved(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !reply?.approvalId) return;
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/city/clients/import-registry', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ approvalId: reply.approvalId, name })
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.code === 'POSSIBLE_DUPLICATE' ? 'Υπάρχει πιθανή διπλοεγγραφή. Έλεγξε τον υπάρχοντα πελάτη στο CITY.'
          : data.code === 'CLIENT_ARCHIVED' ? 'Υπάρχει ήδη αρχειοθετημένος πελάτης με αυτό το ΑΦΜ.'
          : data.code === 'APPROVAL_EXPIRED' ? 'Η προεπισκόπηση έληξε. Κάνε νέα αναζήτηση.' : 'Η εισαγωγή δεν ολοκληρώθηκε.');
        return;
      }
      onImported(data.outcome === 'created' ? 'Ο πελάτης εισήχθη στο CITY.'
        : data.outcome === 'updated' ? 'Συμπληρώθηκαν στοιχεία στον υπάρχοντα πελάτη.' : 'Η εισαγωγή είχε ήδη ολοκληρωθεί.');
    } catch { setError('Η εισαγωγή δεν ολοκληρώθηκε.'); }
    finally { setBusy(false); }
  }

  return <section ref={section} tabIndex={-1} aria-label="Αναζήτηση και εισαγωγή πελάτη" style={{ marginTop: 18 }}>
    <h3>Αναζήτηση με ΑΦΜ</h3>
    <form onSubmit={search} style={{ display: 'flex', alignItems: 'end', gap: 8, flexWrap: 'wrap' }}>
      <label>Χώρα
        <select value={country} onChange={event => { setCountry(event.target.value); clearPreview(); }} disabled={busy}
          style={{ display: 'block', padding: 9 }}>
          <option value="">Επίλεξε χώρα</option>
          {viesCountries.map(code => <option key={code} value={code}>
            {code === 'XI' ? 'Βόρεια Ιρλανδία (XI)' : regions.of(code === 'EL' ? 'GR' : code)}
          </option>)}
        </select>
      </label>
      <label>ΑΦΜ
        <input value={vat} onChange={event => { setVat(event.target.value); clearPreview(); }} disabled={busy}
          maxLength={32} required style={{ display: 'block', padding: 9 }} />
      </label>
      <button className="button button-green" disabled={busy || !identity || (country === 'EL' && !gemiEnabled)}>Αναζήτηση</button>
      <button className="button button-outline" type="button" disabled={busy} onClick={onClose}>Κλείσιμο</button>
    </form>
    {country === 'EL' && !gemiEnabled && <p>Η αναζήτηση ελληνικού ΑΦΜ χρειάζεται κλειδί API ΓΕΜΗ.</p>}
    {error && <p role="alert">{error}</p>}
    {reply && <>
      <h4>{reply.source === 'gemi' ? 'Business Portal · ΓΕΜΗ Open Data' : 'VIES'}</h4>
      <p role="status">{resultLabel[reply.result.status]}</p>
      <p>ΑΦΜ {reply.identity.country}{reply.identity.vat}</p>
      <CityRegistryDetails result={reply.result} />
      {reply.source === 'gemi' && <p><a href="https://opendata.businessportal.gr/" rel="noreferrer" target="_blank">Πηγή ΓΕΜΗ Open Data</a></p>}
      {reply.approvalId && <form onSubmit={importApproved}>
        <p>Η εισαγωγή δημιουργεί πελάτη ή συμπληρώνει κενά στοιχεία του υπάρχοντος πελάτη με το ίδιο ΑΦΜ.</p>
        {!reply.result.name && <label>Επωνυμία
          <input required value={name} onChange={event => setName(event.target.value)} maxLength={200} disabled={busy} />
        </label>}
        <button className="button button-green" disabled={busy || (!reply.result.name && !name.trim())}>Έγκριση και εισαγωγή</button>
      </form>}
    </>}
  </section>;
}

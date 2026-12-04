'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { gemiProfileTextLimit, gemiPublicityUrl } from '@/lib/city-gemi-publicity';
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
  return <><dl>{fields.map(([label, value]) => <div key={label}>
    <dt><b>{label}</b></dt><dd>{value}</dd>
  </div>)}</dl>{result.verification === 'publicity_copy' && result.sourceUrl &&
    <p><a href={result.sourceUrl} rel="noreferrer" target="_blank">Καρτέλα στη Δημοσιότητα ΓΕΜΗ</a>
      {' · Στοιχεία που επικόλλησε ο χρήστης'}</p>}</>;
}

export function CityVatLookup({ initialCountry, initialVat, onClose, onImported }: {
  initialCountry: string; initialVat: string;
  onClose: () => void; onImported: (message: string) => void;
}) {
  const [country, setCountry] = useState(initialCountry === 'GR' ? 'EL' : initialCountry);
  const [vat, setVat] = useState(initialVat);
  const [reply, setReply] = useState<Reply | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [publicityOpened, setPublicityOpened] = useState(false);
  const [publicityFound, setPublicityFound] = useState(false);
  const [copiedVat, setCopiedVat] = useState(false);
  const [companyUrl, setCompanyUrl] = useState('');
  const [profileText, setProfileText] = useState('');
  const section = useRef<HTMLElement>(null);
  const identity = normalizeVat(country, vat);
  useEffect(() => {
    section.current?.scrollIntoView({ block: 'nearest' });
    section.current?.focus({ preventScroll: true });
  }, []);

  function clearPreview() { setReply(null); setName(''); setError(''); }
  function resetSearch() {
    clearPreview();
    setPublicityOpened(false); setPublicityFound(false); setCopiedVat(false);
    setCompanyUrl(''); setProfileText('');
  }

  function openPublicity() {
    if (!identity) return;
    setPublicityOpened(true);
    const afm = identity.vat;
    void navigator.clipboard?.writeText(afm).then(() => setCopiedVat(true)).catch(() => {});
  }

  async function search(action: 'publicity' | 'vies') {
    if (busy || !identity) return;
    setBusy(true); clearPreview();
    try {
      const options = action === 'publicity' ? { sourceUrl: companyUrl, profileText }
        : { publicityOutcome: identity.country === 'EL' ? 'not_found' : undefined };
      const response = await fetch('/api/city/clients/vat-lookup', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...identity, action, ...options })
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.code === 'INVALID_GEMI_URL' ? 'Επικόλλησε τον σύνδεσμο της εταιρείας από τη Δημοσιότητα ΓΕΜΗ.'
          : data.code === 'GEMI_VAT_MISMATCH' ? 'Το ΑΦΜ της καρτέλας διαφέρει από το ΑΦΜ της αναζήτησης.'
          : data.code === 'INVALID_GEMI_PROFILE' ? 'Αντέγραψε την επωνυμία και τα βασικά στοιχεία της ίδιας καρτέλας ΓΕΜΗ.'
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
          : data.code === 'GEMI_REGISTRATION_CONFLICT' ? 'Ο πελάτης έχει ήδη διαφορετικό αριθμό ΓΕΜΗ. Έλεγξε αν επέλεξες την έδρα ή υποκατάστημα.'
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
    <form onSubmit={event => {
      event.preventDefault();
      if (country !== 'EL') void search('vies');
    }} style={{ display: 'flex', alignItems: 'end', gap: 8, flexWrap: 'wrap' }}>
      <label>Χώρα
        <select value={country} onChange={event => { setCountry(event.target.value); resetSearch(); }} disabled={busy}
          style={{ display: 'block', padding: 9 }}>
          <option value="">Επίλεξε χώρα</option>
          {viesCountries.map(code => <option key={code} value={code}>
            {code === 'XI' ? 'Βόρεια Ιρλανδία (XI)' : regions.of(code === 'EL' ? 'GR' : code)}
          </option>)}
        </select>
      </label>
      <label>ΑΦΜ
        <input value={vat} onChange={event => { setVat(event.target.value); resetSearch(); }} disabled={busy}
          inputMode={country === 'EL' ? 'numeric' : 'text'}
          maxLength={32} required style={{ display: 'block', padding: 9 }} />
      </label>
      {country === 'EL'
        ? identity && !busy
          ? <a className="button button-green" href={gemiPublicityUrl} rel="noreferrer" target="_blank"
              onClick={openPublicity}>Άνοιγμα Δημοσιότητας και αντιγραφή ΑΦΜ</a>
          : <button className="button button-green" type="button" disabled>Άνοιγμα Δημοσιότητας ΓΕΜΗ</button>
        : <button className="button button-green" disabled={busy || !identity}>Έλεγχος VIES</button>}
      <button className="button button-outline" type="button" disabled={busy} onClick={onClose}>Κλείσιμο</button>
    </form>
    {identity?.country === 'EL' && publicityOpened && <div style={{ marginTop: 12 }}>
      <p role="status">{copiedVat ? 'Το ΑΦΜ αντιγράφηκε.' : 'ΑΦΜ για αντιγραφή: ' + identity.vat}
        {' '}Κάνε την αναζήτηση στην καρτέλα της Δημοσιότητας και επίλεξε το αποτέλεσμα εδώ.</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="button button-outline" disabled={busy} aria-expanded={publicityFound}
          onClick={() => { clearPreview(); setPublicityFound(true); }}>Βρέθηκε εταιρεία</button>
        <button type="button" className="button button-outline" disabled={busy}
          onClick={() => { setPublicityFound(false); void search('vies'); }}>Κανένα αποτέλεσμα · Έλεγχος VIES</button>
      </div>
      {publicityFound && <form onSubmit={event => { event.preventDefault(); void search('publicity'); }}>
        <p>Αν βρεθούν πολλές εγγραφές για το ίδιο ΑΦΜ, επίλεξε την έδρα. Αντέγραψε τον σύνδεσμο και τα βασικά στοιχεία,
          ξεκινώντας από την επωνυμία. Για email και τηλέφωνο, άνοιξε τα «Στοιχεία Επικοινωνίας» και συμπερίλαβέ τα στην αντιγραφή.</p>
        <label style={{ display: 'block' }}>Σύνδεσμος καρτέλας ΓΕΜΗ
          <input type="url" required maxLength={200} disabled={busy} value={companyUrl}
            style={{ display: 'block', width: '100%', maxWidth: 620 }}
            onChange={event => { setCompanyUrl(event.target.value); clearPreview(); }} />
        </label>
        <label style={{ display: 'block', marginTop: 8 }}>Κείμενο καρτέλας ΓΕΜΗ
          <textarea required rows={5} maxLength={gemiProfileTextLimit} disabled={busy} value={profileText}
            style={{ display: 'block', width: '100%', maxWidth: 620 }}
            onChange={event => { setProfileText(event.target.value); clearPreview(); }} />
        </label>
        <button className="button button-green" disabled={busy || !companyUrl.trim() || !profileText.trim()}>Προεπισκόπηση</button>
      </form>}
    </div>}
    {busy && <p role="status">Επεξεργασία…</p>}
    {error && <p role="alert">{error}</p>}
    {reply && <>
      <h4>{reply.source === 'gemi' ? 'Δημοσιότητα ΓΕΜΗ' : 'VIES'}</h4>
      <p role="status">{resultLabel[reply.result.status]}</p>
      <p>ΑΦΜ {reply.identity.country}{reply.identity.vat}</p>
      <CityRegistryDetails result={reply.result} />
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

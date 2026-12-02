'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { compareVatField, normalizeVat, viesCountries, type VatLookupResult, type VatProvider } from '@/lib/city-vat-fields';

type Reply = { result: VatLookupResult; cached: boolean; requestedAt: string };
const regions = new Intl.DisplayNames('el', { type: 'region' });
const providerName = { vies: 'VIES', bizlist: 'BizList' };
const resultLabel = {
  valid: 'Ενεργό για ενδοκοινοτικές συναλλαγές',
  invalid: 'Δεν βρέθηκε ενεργή εγγραφή VIES για ενδοκοινοτικές συναλλαγές',
  found: 'Βρέθηκαν εταιρικά στοιχεία',
  not_found: 'Η υπηρεσία δεν βρήκε εταιρεία με αυτό το ΑΦΜ',
  needs_review: 'Η απάντηση χρειάζεται χειροκίνητο έλεγχο',
  unavailable: 'Ο έλεγχος δεν ολοκληρώθηκε',
  insufficient_credits: 'Δεν επαρκούν τα API credits του BizList',
  pending: 'Υπάρχει ήδη έλεγχος σε εξέλιξη'
};

export function CityVatLookup({ initialCountry, initialVat, bizListEnabled, onClose }: {
  initialCountry: string;
  initialVat: string;
  bizListEnabled: boolean;
  onClose: () => void;
}) {
  const [country, setCountry] = useState(initialCountry === 'GR' ? 'EL' : initialCountry);
  const [vat, setVat] = useState(initialVat);
  const [results, setResults] = useState<Partial<Record<VatProvider, Reply>>>({});
  const [busy, setBusy] = useState<VatProvider | null>(null);
  const [error, setError] = useState('');
  const section = useRef<HTMLElement>(null);
  const identity = normalizeVat(country, vat);
  useEffect(() => {
    section.current?.scrollIntoView({ block: 'nearest' });
    section.current?.focus({ preventScroll: true });
  }, []);

  function changeCountry(value: string) {
    setCountry(value); setResults({}); setError('');
  }
  function changeVat(value: string) {
    setVat(value); setResults({}); setError('');
  }

  async function check(provider: VatProvider) {
    if (busy || !identity || (provider === 'bizlist' && (!bizListEnabled || identity.country !== 'EL'))) return;
    setBusy(provider);
    setError('');
    try {
      const response = await fetch('/api/city/clients/vat-lookup', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, country, vat })
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => null);
        setError(detail?.code === 'BIZLIST_NOT_CONFIGURED'
          ? 'Το BizList χρειάζεται κλειδί API στον διακομιστή.'
          : 'Η αναζήτηση δεν ολοκληρώθηκε. Έλεγξε την πρόσβαση στο CITY.');
        return;
      }
      const reply = await response.json() as Reply;
      setResults(current => ({ ...current, [provider]: reply }));
    } catch {
      setError('Η σύνδεση με το CITY δεν ολοκληρώθηκε.');
    } finally { setBusy(null); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void check('vies');
  }
  const verified = results.vies?.result;
  const profile = results.bizlist?.result;
  const comparisons = verified?.status === 'valid' && profile?.status === 'found'
    ? [['Επωνυμία', compareVatField(verified.name, profile.name)],
       ['Διεύθυνση', compareVatField(verified.address, profile.address)]].filter(([, value]) => value !== 'unavailable')
    : [];
  return <section ref={section} tabIndex={-1} aria-label="Έλεγχος ΑΦΜ και εταιρικών στοιχείων" style={{ marginTop: 18 }}>
    <h3>Έλεγχος ΑΦΜ</h3>
    <form onSubmit={submit} style={{ display: 'flex', alignItems: 'end', gap: 8, flexWrap: 'wrap' }}>
      <label>Χώρα
        <select value={country} onChange={event => changeCountry(event.target.value)} disabled={!!busy}
          style={{ display: 'block', padding: 9 }}>
          <option value="">Επίλεξε χώρα</option>
          {viesCountries.map(code => <option key={code} value={code}>
            {code === 'XI' ? 'Βόρεια Ιρλανδία (XI)' : regions.of(code === 'EL' ? 'GR' : code)}
          </option>)}
        </select>
      </label>
      <label>ΑΦΜ
        <input value={vat} onChange={event => changeVat(event.target.value)} disabled={!!busy}
          maxLength={32} required style={{ display: 'block', padding: 9 }} />
      </label>
      <button className="button button-green" disabled={!!busy || !identity}>
        {busy === 'vies' ? 'Έλεγχος…' : 'Έλεγχος με VIES'}
      </button>
      {country === 'EL' && bizListEnabled && <button className="button button-outline" type="button"
        disabled={!!busy || !identity} onClick={() => void check('bizlist')}>
        {busy === 'bizlist' ? 'Αναζήτηση…' : 'BizList · 1 API credit αν βρεθεί'}
      </button>}
      <button className="button button-outline" type="button" disabled={!!busy} onClick={onClose}>Κλείσιμο</button>
    </form>
    {country === 'EL' && !bizListEnabled && <p>Η αναζήτηση BizList χρειάζεται κλειδί API.</p>}
    {error && <p role="alert">{error}</p>}
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24 }}>
      {(['vies', 'bizlist'] as const).map(provider => {
        const reply = results[provider];
        if (!reply) return null;
        const { result } = reply;
        return <section key={provider} aria-label={providerName[provider]}>
          <h4>{providerName[provider]}</h4>
          <p role="status">{resultLabel[result.status]}</p>
          {result.name && <p><b>{result.name}</b></p>}
          {result.address && <p>{result.address}</p>}
          {result.registration && <p>Αριθμός ΓΕΜΗ {result.registration}</p>}
          {result.legalType && <p>{result.legalType}</p>}
          <small>{reply.cached ? 'Αποτέλεσμα από τον έλεγχο του τελευταίου 24ώρου · ' : ''}
            {new Date(reply.requestedAt).toLocaleString('el-GR')}</small>
        </section>;
      })}
    </div>
    {comparisons.length > 0 && <ul aria-label="Σύγκριση στοιχείων VIES και BizList">
      {comparisons.map(([label, value]) => <li key={label}>
        {label} · {value === 'matches' ? 'Συμφωνεί' : 'Διαφέρει, χρειάζεται έλεγχο'}
      </li>)}
    </ul>}
  </section>;
}

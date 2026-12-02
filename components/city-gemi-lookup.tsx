'use client';

import { useState, type FormEvent } from 'react';
import type { GemiResult } from '@/lib/city-gemi';

export function CityGemiLookup({ onClose }: { onClose: () => void }) {
  const [afm, setAfm] = useState('');
  const [result, setResult] = useState<GemiResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setResult(null);
    setError('');
    try {
      const response = await fetch('/api/city/clients/lookup-gemi', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ afm })
      });
      if (response.status === 400) {
        setError('Συμπλήρωσε ελληνικό ΑΦΜ 9 ψηφίων.');
        return;
      }
      if (!response.ok) {
        setError('Η αναζήτηση στο ΓΕΜΗ δεν είναι διαθέσιμη αυτή τη στιγμή.');
        return;
      }
      setResult(await response.json() as GemiResult);
    } catch {
      setError('Η αναζήτηση στο ΓΕΜΗ δεν ολοκληρώθηκε.');
    } finally { setBusy(false); }
  }

  const company = result?.status === 'found' ? result.company : null;
  const location = company
    ? [[company.street, company.streetNumber].filter(Boolean).join(' '),
       [company.postcode, company.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
    : '';
  return <section aria-label="Αναζήτηση εταιρικών στοιχείων στο ΓΕΜΗ" style={{ marginTop: 18 }}>
    <h3>Αναζήτηση στο ΓΕΜΗ</h3>
    <form onSubmit={event => void search(event)} style={{ display: 'flex', alignItems: 'end', gap: 8, flexWrap: 'wrap' }}>
      <label>Ελληνικό ΑΦΜ
        <input value={afm} onChange={event => { setAfm(event.target.value); setResult(null); setError(''); }}
          required maxLength={14} disabled={busy} style={{ display: 'block', padding: 9 }} />
      </label>
      <button className="button button-green" disabled={busy || !afm.trim()}>
        {busy ? 'Αναζήτηση…' : 'Αναζήτηση'}
      </button>
      <button className="button button-outline" type="button" disabled={busy} onClick={onClose}>Κλείσιμο</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {result?.status === 'not_found' && <p role="status">Το ΓΕΜΗ δεν επέστρεψε επιχείρηση για αυτό το ΑΦΜ.</p>}
    {result?.status === 'needs_review' && <p role="status">Το ΓΕΜΗ δεν επέστρεψε μία σαφή αντιστοίχιση. Έλεγξε τη μερίδα χειροκίνητα.</p>}
    {company && <div role="status">
      <dl>
        <dt>Επωνυμία</dt><dd>{company.name}</dd>
        <dt>ΑΦΜ και αριθμός ΓΕΜΗ</dt><dd>{company.afm} · {company.registration}</dd>
        {location && <><dt>Έδρα</dt><dd>{location}</dd></>}
        {company.legalType && <><dt>Νομική μορφή</dt><dd>{company.legalType}</dd></>}
        {company.status && <><dt>Κατάσταση</dt><dd>{company.status}</dd></>}
      </dl>
      <p><a href="https://opendata.businessportal.gr/" target="_blank" rel="noreferrer">Πηγή ΓΕΜΗ Open Data</a></p>
    </div>}
  </section>;
}

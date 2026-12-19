'use client';

import { useState, type FormEvent } from 'react';
import { readTimologioRows, type TimologioPlanRow } from '@/lib/timologio-clients';

const endpoint = '/api/city/clients/import-timologio';
const statuses = {
  new: 'Νέος πελάτης',
  link: 'Πιθανή αντιστοίχιση',
  existing: 'Ήδη εισαγμένος',
  review: 'Χρειάζεται έλεγχο',
  invalid: 'Μη έγκυρα στοιχεία'
};

async function submit(body: object): Promise<unknown> {
  const response = await fetch(endpoint, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (response.status === 409) throw new Error('Οι αντιστοιχίσεις άλλαξαν. Κάνε νέα προεπισκόπηση.');
  if (response.status === 403) throw new Error('Η εισαγωγή απαιτεί πρόσβαση διαχειριστή.');
  if (response.status === 413) throw new Error('Χρησιμοποίησε μικρότερη παρτίδα πελατών.');
  if (!response.ok) throw new Error('Η εισαγωγή δεν ολοκληρώθηκε. Έλεγξε το αρχείο και δοκίμασε ξανά.');
  return response.json();
}

export function CityTimologioImport({ onClose, onImported }: {
  onClose: () => void;
  onImported: (message: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<unknown[][]>([]);
  const [plan, setPlan] = useState<TimologioPlanRow[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy) return;
    setBusy(true);
    setError('');
    setPlan([]);
    try {
      if (!/\.xlsx$/i.test(file.name) || file.size > 2 * 1024 * 1024)
        throw new Error('TIMOLOGIO_FILE_TYPE');
      const { readSheet } = await import('read-excel-file/browser');
      const parsed = readTimologioRows(await readSheet(file));
      const { plan: next } = await submit({ mode: 'preview', rows: parsed }) as { plan: TimologioPlanRow[] };
      setRows(parsed);
      setPlan(next);
      setSelected(new Set());
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : '';
      setError(code === 'TIMOLOGIO_HEADERS'
        ? 'Λείπουν οι στήλες Κωδικός, Επωνυμία ή ΑΦΜ. Επίλεξε το Excel από τη σελίδα Πελάτες του timologio.'
        : code === 'TIMOLOGIO_ROW_COUNT' ? 'Το φύλλο πρέπει να περιέχει από 1 έως 1.000 πελάτες.'
        : code === 'TIMOLOGIO_FILE_TYPE' ? 'Επίλεξε αρχείο .xlsx έως 2 MB.'
        : code.startsWith('Η ') || code.startsWith('Χρησιμοποίησε') ? code
        : 'Αδυναμία ανάγνωσης του Excel.');
    } finally { setBusy(false); }
  }

  async function commit() {
    if (busy || !selected.size) return;
    setBusy(true);
    setError('');
    try {
      const choices = plan.filter(row => selected.has(row.row))
        .map(row => ({ row: row.row, clientId: row.match?.id ?? null }));
      const result = await submit({ mode: 'commit', rows, selected: choices }) as {
        created: number; linked: number; alreadyImported: number;
      };
      onImported(`Νέοι πελάτες ${result.created} · Συνδέθηκαν ${result.linked} · Ήδη εισαγμένοι ${result.alreadyImported}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Η εισαγωγή δεν ολοκληρώθηκε.');
    } finally { setBusy(false); }
  }

  function toggle(row: number, checked: boolean) {
    setSelected(previous => {
      const next = new Set(previous);
      if (checked) next.add(row);
      else next.delete(row);
      return next;
    });
  }

  return <section aria-label="Εισαγωγή από timologio" style={{ marginTop: 18 }}>
    <h3>Εισαγωγή πελατών από timologio</h3>
    <p>Επίλεξε το αρχείο από <b>timologio → Πελάτες → Excel</b>.</p>
    <form onSubmit={event => void preview(event)} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      <input type="file" accept=".xlsx" aria-label="Excel πελατών timologio" disabled={busy}
        onChange={event => { setFile(event.target.files?.[0] ?? null); setPlan([]); setRows([]); setError(''); }} />
      <button className="button button-outline" disabled={!file || busy}>{busy ? 'Επεξεργασία…' : 'Προεπισκόπηση'}</button>
      <button className="button button-outline" type="button" disabled={busy} onClick={onClose}>Κλείσιμο</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {plan.length > 0 && <>
      <p>Επίλεξε ποιες γραμμές θα καταχωριστούν. Οι πιθανές αντιστοιχίσεις θέλουν επιλογή από εσένα.</p>
      {plan.some(row => row.status === 'new') && <button type="button" className="button button-outline" disabled={busy}
        onClick={() => setSelected(previous => new Set([...previous, ...plan.filter(row => row.status === 'new').map(row => row.row)]))}>
        Επιλογή όλων των νέων
      </button>}
      <div className="scroll-x" style={{ marginTop: 10, maxHeight: 420, overflow: 'auto' }}>
        <table>
          <thead><tr><th>Επιλογή</th><th>Κωδικός</th><th>Πελάτης</th><th>ΑΦΜ</th><th>Κατάσταση</th></tr></thead>
          <tbody>{plan.map(({ row, client, status, match }) => <tr key={row}>
            <td data-label="Επιλογή">{(status === 'new' || status === 'link') && <input type="checkbox" checked={selected.has(row)}
              aria-label={`Εισαγωγή γραμμής ${String(rows[row][0])}`} disabled={busy}
              onChange={event => toggle(row, event.target.checked)} />}</td>
            <td data-label="Κωδικός">{client?.code ?? `Γραμμή ${String(rows[row][0])}`}</td>
            <td data-label="Πελάτης">{client?.name ?? '—'}{(client?.address || client?.city) && <small style={{ display: 'block' }}>
              {[client.address, client.city].filter(Boolean).join(', ')}
            </small>}</td>
            <td data-label="ΑΦΜ">{client?.vatNumber
              ? [client.vatCountry, client.vatNumber].filter(Boolean).join(' ')
              : '—'}
              {client?.vatNumber && !client.vatCountry && <small style={{ display: 'block' }}>Χώρα προς συμπλήρωση</small>}</td>
            <td data-label="Κατάσταση">{statuses[status]}{match && <small style={{ display: 'block' }}>
              {match.name}{match.city && ' · ' + match.city}
            </small>}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <button type="button" className="button button-green" style={{ marginTop: 12 }}
        disabled={busy || !selected.size} onClick={() => void commit()}>
        Αποθήκευση επιλεγμένων ({selected.size})
      </button>
    </>}
  </section>;
}

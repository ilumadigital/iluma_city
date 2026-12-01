'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

type Lead = {
  id: string; company_name: string; city: string | null;
  phone: string | null; source: string | null;
  status: 'to_call' | 'retry' | 'booked' | 'qualified' | 'lost';
  created_at: string;
};
type Payload = { organization_id: string; leads: Lead[] };
type FormState = { company_name: string; city: string; phone: string; source: string };
const initial: FormState = { company_name: '', city: '', phone: '', source: 'manual' };
const names: Record<Lead['status'], string> = {
  to_call: 'Για κλήση', retry: 'Επανάκληση', booked: 'Ραντεβού',
  qualified: 'Qualified', lost: 'Χαμένο'
};

export function CityLeads() {
  const [items, setItems] = useState<Lead[]>([]);
  const [form, setForm] = useState<FormState>(initial);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [changing, setChanging] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState('');
  const retryKey = useRef<string | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const response = await fetch('/api/city/leads', { cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) throw new Error(response.status === 503
        ? 'Το CRM δεν έχει ενεργοποιηθεί ακόμη.' : response.status === 403
        ? 'Δεν έχεις πρόσβαση στο πελατολόγιο.' : 'Δεν ήταν δυνατή η φόρτωση των Leads.');
      const data = await response.json() as Payload;
      setItems(data.leads);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Σφάλμα φόρτωσης');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form.company_name.trim() || saving) return;
    setSaving(true); setError(''); setSaved('');
    try {
      const key = retryKey.current || crypto.randomUUID();
      retryKey.current = key;
      const response = await fetch('/api/city/leads', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({
          company_name: form.company_name.trim(),
          city: form.city.trim() || null,
          phone: form.phone.trim() || null,
          source: form.source.trim() || null
        })
      });
      if (!response.ok) throw new Error(response.status === 403
        ? 'Δεν επιτρέπεται η καταχώριση.' : response.status === 503
        ? 'Το CRM δεν είναι διαθέσιμο.' : 'Η καταχώριση απέτυχε.');
      retryKey.current = null;
      setSaved('Το Lead αποθηκεύτηκε στη βάση.');
      setEditing(false); setForm(initial);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Σφάλμα αποθήκευσης');
    } finally { setSaving(false); }
  }

  async function changeStatus(lead: Lead, status: Lead['status']) {
    if (changing || status === lead.status) return;
    setChanging(lead.id); setError(''); setSaved('');
    try {
      const response = await fetch('/api/city/leads/' + encodeURIComponent(lead.id), {
        method: 'PATCH', credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID()
        },
        body: JSON.stringify({ status, expected_status: lead.status })
      });
      if (!response.ok) {
        if (response.status === 409) {
          await load();
          throw new Error('Η κατάσταση έχει ήδη αλλάξει. Η λίστα ανανεώθηκε.');
        }
        throw new Error(response.status === 403
          ? 'Δεν έχεις δικαίωμα αλλαγής κατάστασης.'
          : 'Η αλλαγή κατάστασης απέτυχε.');
      }
      await load();
      setSaved('Η κατάσταση αποθηκεύτηκε στη βάση.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Σφάλμα αποθήκευσης');
    } finally { setChanging(null); }
  }

  return <>
    <div className="metrics four">
      <div className="metric"><span className="eyebrow">LEADS</span><strong>{items.length}</strong><small>Αποθηκευμένα στο CITY</small></div>
      <div className="metric"><span className="eyebrow">TO CALL</span><strong>{items.filter(x => x.status === 'to_call').length}</strong></div>
      <div className="metric"><span className="eyebrow">RETRY</span><strong>{items.filter(x => x.status === 'retry').length}</strong></div>
      <div className="metric"><span className="eyebrow">BOOKED</span><strong>{items.filter(x => x.status === 'booked').length}</strong></div>
    </div>
    <section className="panel">
      <header><h2>Πραγματικά Leads</h2><p>Οι αλλαγές αποθηκεύονται στην PostgreSQL και παραμένουν μετά από ανανέωση.</p></header>
      <div className="panel-body">
        <button className="button button-green" type="button" onClick={() => setEditing(v => !v)}>{editing ? 'Ακύρωση' : '+ Νέο Lead'}</button>
        {editing && <form onSubmit={submit} style={{ display:'grid',gap:12,marginTop:18,maxWidth:520 }}>
          <label>Επιχείρηση *<input required maxLength={200} value={form.company_name} onChange={e => { retryKey.current=null;setForm(f=>({...f, company_name:e.target.value})); }} placeholder="Επωνυμία επιχείρησης" /></label>
          <label>Πόλη<input maxLength={120} value={form.city} onChange={e => { retryKey.current=null;setForm(f=>({...f,city:e.target.value})); }} /></label>
          <label>Τηλέφωνο<input maxLength={60} value={form.phone} onChange={e => { retryKey.current=null;setForm(f=>({...f,phone:e.target.value})); }} /></label>
          <label>Πηγή<input maxLength={120} value={form.source} onChange={e => { retryKey.current=null;setForm(f=>({...f,source:e.target.value})); }} /></label>
          <button className="button button-green" type="submit" disabled={saving}>{saving?'Αποθήκευση…':'Αποθήκευση Lead'}</button>
        </form>}
        {saved && <p role="status">{saved}</p>}
        {error && <p role="alert">{error} <button type="button" onClick={() => void load()}>Επανάληψη</button></p>}
        {loading ? <p>Φόρτωση…</p> : <div className="scroll-x" style={{marginTop:18}}>
          <table><thead><tr><th>Επιχείρηση</th><th>Πόλη</th><th>Τηλέφωνο</th><th>Πηγή</th><th>Κατάσταση</th></tr></thead>
          <tbody>{items.length ? items.map(lead => <tr key={lead.id}>
            <td><b>{lead.company_name}</b></td><td>{lead.city||'—'}</td><td>{lead.phone||'—'}</td>
            <td>{lead.source||'—'}</td><td>
              <select aria-label={'Κατάσταση για ' + lead.company_name}
                value={lead.status} disabled={changing !== null}
                onChange={event => void changeStatus(lead, event.target.value as Lead['status'])}
                style={{minWidth:140,padding:7,borderRadius:6}}>
                {(Object.keys(names) as Lead['status'][]).map(status =>
                  <option value={status} key={status}>{names[status]}</option>
                )}
              </select>
            </td>
          </tr>) : <tr><td colSpan={5}>Δεν υπάρχουν Leads ακόμη.</td></tr>}</tbody></table>
        </div>}
      </div>
    </section>
  </>;
}

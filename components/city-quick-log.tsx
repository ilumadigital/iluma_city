'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type LeadOption = { id: string; company_name: string };
type Activity = {
  id: string; lead_id: string | null; company_name: string | null;
  kind: 'call' | 'message' | 'status_change';
  outcome: string | null; note: string | null; occurred_at: string;
};
type ResponseData = { leads: LeadOption[]; activities: Activity[] };
type Outcome = 'Booked' | 'SMS / Email' | 'No';

const statusNames: Record<string, string> = {
  to_call: 'Για κλήση', retry: 'Επανάκληση', booked: 'Ραντεβού',
  qualified: 'Qualified', lost: 'Χαμένο'
};

export function CityQuickLog() {
  const [leads, setLeads] = useState<LeadOption[]>([]);
  const [entries, setEntries] = useState<Activity[]>([]);
  const [selectedLead, setSelectedLead] = useState('');
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const retryKey = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/city/activities', {
        cache: 'no-store', credentials: 'same-origin'
      });
      if (!response.ok) throw new Error(response.status === 403
        ? 'Δεν έχεις πρόσβαση στο Quick Log.'
        : 'Δεν ήταν δυνατή η φόρτωση του Quick Log.');
      const data = await response.json() as ResponseData;
      setLeads(data.leads);
      setEntries(data.activities);
      setError('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Σφάλμα φόρτωσης');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function record(outcome: Outcome) {
    if (!selectedLead || saving) return;
    setSaving(true); setError(''); setMessage('');
    const key = retryKey.current || crypto.randomUUID();
    retryKey.current = key;
    try {
      const response = await fetch('/api/city/activities', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({ lead_id: selectedLead, outcome, note: note.trim() || null })
      });
      if (!response.ok) {
        if (response.status === 403) throw new Error('Δεν έχεις δικαίωμα καταχώρισης.');
        throw new Error('Η ενέργεια δεν αποθηκεύτηκε.');
      }
      retryKey.current = null;
      setNote('');
      await load();
      setMessage('Η ενέργεια αποθηκεύτηκε στη βάση.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Σφάλμα καταχώρισης');
    } finally { setSaving(false); }
  }

  return <>
    <div className="metrics four">
      <div className="metric"><span className="eyebrow">RECENT LOGS</span><strong>{entries.length}</strong><small>Οι τελευταίες 100 εγγραφές</small></div>
      <div className="metric"><span className="eyebrow">BOOKED</span><strong>{entries.filter(x => x.outcome === 'Booked').length}</strong></div>
      <div className="metric"><span className="eyebrow">SMS / EMAIL</span><strong>{entries.filter(x => x.outcome === 'SMS / Email').length}</strong></div>
      <div className="metric"><span className="eyebrow">NO</span><strong>{entries.filter(x => x.outcome === 'No').length}</strong></div>
    </div>
    <section className="panel">
      <header><h2>Quick Log</h2><p>Καταχώριση ενεργειών συνδεδεμένων με πραγματικά Leads.</p></header>
      <div className="panel-body">
        <div className="action-form" style={{display:'flex',flexWrap:'wrap',gap:10}}>
          <select aria-label="Επιλογή Lead"
            value={selectedLead}
            onChange={event => {
              retryKey.current = null;
              setSelectedLead(event.target.value);
            }}
            style={{padding:10,borderRadius:6,minWidth:190}}>
            <option value="">Επίλεξε Lead…</option>
            {leads.map(lead =>
              <option key={lead.id} value={lead.id}>{lead.company_name}</option>
            )}
          </select>
          <button type="button" className="button button-green" disabled={!selectedLead || saving}
            onClick={() => void record('Booked')}>✓ Booked</button>
          <button type="button" className="button button-amber" disabled={!selectedLead || saving}
            onClick={() => void record('SMS / Email')}>✉ SMS / Email</button>
          <button type="button" className="button button-red" disabled={!selectedLead || saving}
            onClick={() => void record('No')}>× No</button>
        </div>
        <label style={{display:'block',marginTop:14,maxWidth:560}}>Σημείωση (προαιρετική)
          <textarea value={note} maxLength={1000} rows={2}
            onChange={event => { retryKey.current = null; setNote(event.target.value); }}
            placeholder="Τι συζητήθηκε;" style={{display:'block',width:'100%',padding:10,borderRadius:6}} />
        </label>
        {message && <p role="status">{message}</p>}
        {error && <p role="alert">{error} <button type="button" onClick={() => void load()}>Επανάληψη</button></p>}
        <div style={{marginTop:20}}>
          <h3>Ιστορικό ενεργειών</h3>
          {loading ? <p>Φόρτωση…</p>
            : entries.length ? entries.map(entry => <div className="activity" key={entry.id}>
              <b>{entry.company_name || 'Lead'}</b>
              <span>
                {entry.kind === 'status_change'
                  ? 'Αλλαγή κατάστασης: ' + (statusNames[entry.outcome || ''] || entry.outcome || '')
                  : entry.outcome}
                {entry.note ? <small>{entry.note}</small> : null}
                <small>{new Date(entry.occurred_at).toLocaleString('el-GR')}</small>
              </span>
            </div>) : <p className="empty">Δεν υπάρχουν ακόμη καταχωρίσεις.</p>}
        </div>
      </div>
    </section>
  </>;
}

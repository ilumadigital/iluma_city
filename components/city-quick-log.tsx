'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type LeadOption = { id: string; company_name: string };
type Outcome = 'Booked' | 'SMS / Email' | 'No'|'No Answer';
type Activity = {
  id: string; lead_id: string | null; company_name: string | null;
  kind: 'call' | 'message' | 'status_change';
  outcome: string | null; note: string | null; occurred_at: string;
  version: number; edited_at: string | null;
};
type ResponseData = { leads: LeadOption[]; activities: Activity[] };

const outcomes: Outcome[] = ['Booked', 'SMS / Email', 'No','No Answer'];
const statusNames: Record<string, string> = {
  to_call: 'Για κλήση', retry: 'Επανάκληση', booked: 'Ραντεβού',
  qualified: 'Qualified', lost: 'Χαμένο'
};

export function CityQuickLog() {
  const [leads, setLeads] = useState<LeadOption[]>([]);
  const [entries, setEntries] = useState<Activity[]>([]);
  const [selectedLead, setSelectedLead] = useState('');
  const [due,dueAt]=useState('');
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLead, setEditLead] = useState('');
  const [editOutcome, setEditOutcome] = useState<Outcome>('Booked');
  const [editNote, setEditNote] = useState('');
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
    if (!selectedLead || saving || busyId) return;
    setSaving(true); setError(''); setMessage('');
    const key = retryKey.current || crypto.randomUUID();
    retryKey.current = key;
    try {
      const response = await fetch('/api/city/activities', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({ lead_id: selectedLead, outcome,due_at:due, note: note.trim() || null })
      });
      if (!response.ok) {
        if (response.status === 403) throw new Error('Δεν έχεις δικαίωμα καταχώρισης.');
        throw new Error('Η ενέργεια δεν αποθηκεύτηκε.');
      }
      retryKey.current = null;
      setNote('');dueAt('');
      await load();
      setMessage('Η ενέργεια αποθηκεύτηκε στη βάση.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Σφάλμα καταχώρισης');
    } finally { setSaving(false); }
  }

  function startEditing(entry: Activity) {
    if (!entry.lead_id || !outcomes.includes(entry.outcome as Outcome)) return;
    setEditingId(entry.id);
    setEditLead(entry.lead_id);
    setEditOutcome(entry.outcome as Outcome);
    setEditNote(entry.note || '');
    setError(''); setMessage('');
  }

  function messageForError(status: number) {
    if (status === 403) return 'Δεν έχεις δικαίωμα επεξεργασίας ή διαγραφής.';
    if (status === 404) return 'Η ενέργεια δεν υπάρχει πλέον ή δεν είναι επεξεργάσιμη.';
    if (status === 409) return 'Η ενέργεια άλλαξε από άλλο χρήστη. Ανανεώθηκε το ιστορικό.';
    return 'Η αλλαγή δεν αποθηκεύτηκε. Δοκίμασε ξανά.';
  }

  async function saveEdit(entry: Activity) {
    if (saving || busyId || !editLead) return;
    setBusyId(entry.id); setError(''); setMessage('');
    try {
      const response = await fetch('/api/city/activities/' + encodeURIComponent(entry.id), {
        method: 'PATCH', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          lead_id: editLead, outcome: editOutcome,
          note: editNote.trim() || null, version: entry.version
        })
      });
      if (!response.ok) {
        const description = messageForError(response.status);
        if (response.status === 409 || response.status === 404) await load();
        throw new Error(description);
      }
      setEditingId(null);
      await load();
      setMessage('Οι αλλαγές αποθηκεύτηκαν στη βάση.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Σφάλμα επεξεργασίας');
    } finally { setBusyId(null); }
  }

  async function removeEntry(entry: Activity) {
    if (saving || busyId) return;
    if (!window.confirm('Να διαγραφεί η ενέργεια από το ιστορικό;')) return;
    setBusyId(entry.id); setError(''); setMessage('');
    try {
      const response = await fetch('/api/city/activities/' + encodeURIComponent(entry.id), {
        method: 'DELETE', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ version: entry.version })
      });
      if (!response.ok) {
        const description = messageForError(response.status);
        if (response.status === 409 || response.status === 404) await load();
        throw new Error(description);
      }
      setEditingId(null);
      await load();
      setMessage('Η ενέργεια αφαιρέθηκε από το ιστορικό.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Σφάλμα διαγραφής');
    } finally { setBusyId(null); }
  }

  return <>
    <div className="metrics four">
      <div className="metric"><span className="eyebrow">RECENT LOGS</span><strong>{entries.length}</strong><small>Οι τελευταίες 100 εγγραφές</small></div>
      <div className="metric"><span className="eyebrow">BOOKED</span><strong>{entries.filter(x => x.outcome === 'Booked').length}</strong></div>
      <div className="metric"><span className="eyebrow">SMS / EMAIL</span><strong>{entries.filter(x => x.outcome === 'SMS / Email').length}</strong></div>
      <div className="metric"><span className="eyebrow">NO</span><strong>{entries.filter(x => x.outcome === 'No').length}</strong></div>
    </div>
    <section className="panel">
      <header><h2>Quick Log</h2><p>Δημιουργία, επεξεργασία και διαγραφή ενεργειών με αποθήκευση στην PostgreSQL.</p></header>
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
          <button type="button" className="button button-green" disabled={!selectedLead || saving || busyId !== null}
            onClick={() => void record('Booked')}>✓ Booked</button>
          <button type="button" className="button button-outline" disabled={!selectedLead||saving||!!busyId} onClick={()=>void record('No Answer')}>Δεν απάντησε</button>
          <label>Ραντεβού ή επανάκληση, ώρα Αθήνας<input type="datetime-local" value={due} onChange={e=>{retryKey.current=null;dueAt(e.target.value)}}/></label>
          <small>Με ημερομηνία το Booked δημιουργεί ραντεβού και το «Δεν απάντησε» επανάκληση. Οι επόμενες αλλαγές γίνονται στο ημερολόγιο.</small>
          <button type="button" className="button button-amber" disabled={!selectedLead || saving || busyId !== null}
            onClick={() => void record('SMS / Email')}>✉ SMS / Email</button>
          <button type="button" className="button button-red" disabled={!selectedLead || saving || busyId !== null}
            onClick={() => void record('No')}>× No</button>
        </div>
        <label style={{display:'block',marginTop:14,maxWidth:560}}>Σημείωση (προαιρετική)
          <textarea value={note} maxLength={1000} rows={2}
            onChange={event => { retryKey.current = null; setNote(event.target.value); }}
            placeholder="Τι συζητήθηκε;" style={{display:'block',width:'100%',padding:10,borderRadius:6}} />
        </label>
        {message && <p role="status">{message}</p>}
        {error && <p role="alert">{error} <button type="button" onClick={() => void load()}>Ανανέωση</button></p>}
        <div style={{marginTop:20}}>
          <h3>Ιστορικό ενεργειών</h3>
          {loading ? <p>Φόρτωση…</p>
            : entries.length ? entries.map(entry => <div className="activity" key={entry.id}
              style={{display:'block',padding:'14px 0'}}>
              <b>{entry.company_name || 'Lead'}</b>
              <span style={{display:'block'}}>
                {entry.kind === 'status_change'
                  ? 'Αλλαγή κατάστασης: ' + (statusNames[entry.outcome || ''] || entry.outcome || '')
                  : entry.outcome}
                {entry.note ? <small style={{display:'block'}}>{entry.note}</small> : null}
                <small style={{display:'block'}}>{new Date(entry.occurred_at).toLocaleString('el-GR')}
                  {entry.edited_at ? ' · Επεξεργασμένο' : ''}
                </small>
              </span>
              {entry.kind !== 'status_change' && editingId !== entry.id &&
                <div style={{display:'flex',gap:8,marginTop:8}}>
                  <button type="button" className="button button-outline" disabled={saving || busyId !== null}
                    onClick={() => startEditing(entry)}>Επεξεργασία</button>
                  <button type="button" className="button button-red" disabled={saving || busyId !== null}
                    onClick={() => void removeEntry(entry)}>Διαγραφή</button>
                </div>}
              {editingId === entry.id && <div style={{display:'grid',gap:9,marginTop:12,maxWidth:480}}>
                <label>Lead
                  <select value={editLead} disabled={busyId !== null}
                    onChange={event => setEditLead(event.target.value)}
                    style={{display:'block',width:'100%',padding:8}}>
                    {entry.lead_id && !leads.some(lead => lead.id === entry.lead_id) &&
                      <option value={entry.lead_id}>{entry.company_name || 'Lead'} (αρχειοθετημένο)</option>}
                    {leads.map(lead => <option key={lead.id} value={lead.id}>{lead.company_name}</option>)}
                  </select>
                </label>
                <label>Αποτέλεσμα
                  <select value={editOutcome} disabled={busyId !== null}
                    onChange={event => setEditOutcome(event.target.value as Outcome)}
                    style={{display:'block',width:'100%',padding:8}}>
                    {outcomes.map(outcome => <option key={outcome}>{outcome}</option>)}
                  </select>
                </label>
                <label>Σημείωση
                  <textarea rows={2} maxLength={1000} value={editNote}
                    onChange={event => setEditNote(event.target.value)}
                    style={{display:'block',width:'100%',padding:8}}/>
                </label>
                <div style={{display:'flex',gap:8}}>
                  <button type="button" className="button button-green" disabled={busyId !== null}
                    onClick={() => void saveEdit(entry)}>Αποθήκευση</button>
                  <button type="button" className="button button-outline" disabled={busyId !== null}
                    onClick={() => setEditingId(null)}>Ακύρωση</button>
                </div>
              </div>}
            </div>) : <p className="empty">Δεν υπάρχουν ακόμη καταχωρίσεις.</p>}
        </div>
        <p style={{marginTop:14,fontSize:12,opacity:0.72}}>Οι αυτόματες αλλαγές κατάστασης αποτελούν ιστορικό ελέγχου και δεν τροποποιούνται. Οι διαγραμμένες καταχωρίσεις αφαιρούνται από την προβολή, αλλά διατηρείται εσωτερικό ίχνος ελέγχου.</p>
      </div>
    </section>
  </>;
}

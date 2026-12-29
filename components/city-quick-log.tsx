'use client';
import { cityLocalDateTime, cityTimestamp } from '@/lib/city-dates';
import { CityDateInput } from './city-date-input';

import { useCallback, useEffect, useRef, useState } from 'react';

type LeadOption = { id: string; company_name: string; status: string; source: string | null };
type Outcome = 'Booked' | 'SMS / Email' | 'No' | 'No Answer';
type Activity = {
  source: string | null;
  display_name: string | null;
  work_kind: string | null;
  work_archived: boolean | null;
  due_at: string | null;
  id: string;
  lead_id: string | null;
  company_name: string | null;
  kind: 'call' | 'message' | 'status_change';
  outcome: string | null;
  note: string | null;
  occurred_at: string;
  version: number;
  edited_at: string | null;
};
type ResponseData = {
  today: string;
  total: number;
  calls: number;
  missed: number;
  declined: number;
  booked: number;
  messages: number;
  sources: string[];
  leads: LeadOption[];
  activities: Activity[];
};

const outcomes: Outcome[] = ['Booked', 'SMS / Email', 'No', 'No Answer'];
const statusNames: Record<string, string> = {
  to_call: 'Για κλήση',
  retry: 'Επανάκληση',
  booked: 'Ραντεβού',
  qualified: 'Qualified',
  lost: 'Χαμένο',
};

export function CityQuickLog() {
  const [stats, setStats] = useState<ResponseData>(),
    [day, setDay] = useState(''),
    [source, setSource] = useState(''),
    [mine, setMine] = useState(false),
    [offset, page] = useState(0);
  const [sync, setSync] = useState(false),
    [query, search] = useState(''),
    [matches, setMatches] = useState<LeadOption[]>([]);
  const requestId = useRef(0);
  const preset = useRef(true);
  const [last, setLast] = useState<string>();
  const [leads, setLeads] = useState<LeadOption[]>([]);
  const [entries, setEntries] = useState<Activity[]>([]);
  const [selectedLead, setSelectedLead] = useState('');
  const dueInput = useRef<HTMLInputElement>(null);
  const [due, dueAt] = useState('');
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

  const options = query.trim() ? matches : leads;
  const chosen = options.find((lead) => lead.id === selectedLead);
  useEffect(() => {
    setMatches([]);
    if (!query.trim()) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetch('/api/city/leads?q=' + encodeURIComponent(query), {
        signal: controller.signal,
        cache: 'no-store',
      })
        .then(async (r) => {
          if (!r.ok) throw Error();
          return r.json();
        })
        .then((data) => {
          if (!controller.signal.aborted) setMatches(data.leads);
        })
        .catch(() => {
          if (!controller.signal.aborted) setError('Δεν ήταν δυνατή η αναζήτηση lead.');
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);
  const load = useCallback(async () => {
    const current = ++requestId.current;
    setLoading(true);
    const params = new URLSearchParams({ day, source, mine: mine ? '1' : '0', offset: String(offset) });
    try {
      const lead = new URLSearchParams(location.search).get('lead');
      if (lead && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(lead))
        params.set('lead', lead);
      const response = await fetch('/api/city/activities?' + params, {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (!response.ok)
        throw new Error(
          response.status === 403
            ? 'Δεν έχεις πρόσβαση στο Quick Log.'
            : 'Δεν ήταν δυνατή η φόρτωση του Quick Log.',
        );
      const data = (await response.json()) as ResponseData;
      if (current !== requestId.current) return;
      if (data.total <= offset && offset) {
        page(Math.floor(Math.max(0, data.total - 1) / 100) * 100);
        return;
      }
      if (preset.current && lead && data.leads.some((item) => item.id === lead)) setSelectedLead(lead);
      preset.current = false;
      setLeads(data.leads);
      setStats(data);
      setEntries(data.activities);
      setError('');
    } catch (caught) {
      if (current === requestId.current) {
        setStats(undefined);
        setEntries([]);
        setError(caught instanceof Error ? caught.message : 'Σφάλμα φόρτωσης');
      }
    } finally {
      if (current === requestId.current) setLoading(false);
    }
  }, [day, source, mine, offset]);

  useEffect(() => {
    setEditingId(null);
    setStats(undefined);
    void load();
    return () => {
      requestId.current++;
    };
  }, [load]);

  async function record(outcome: Outcome) {
    if (!chosen || saving || busyId || dueInput.current?.reportValidity() === false) return;
    if (due && !['Booked', 'No Answer'].includes(outcome)) {
      setError('Αφαίρεσε την ώρα ή επίλεξε Booked ή Δεν απάντησε.');
      return;
    }
    const next =
      outcome === 'Booked' ? 'booked' : outcome === 'No Answer' ? 'retry' : outcome === 'No' ? 'lost' : null;
    const change = !!next && sync && chosen.status !== next;
    if (
      change &&
      next &&
      !confirm(
        'Να αλλάξει η κατάσταση της επιχείρησης «' +
          chosen.company_name +
          '» από «' +
          statusNames[chosen.status] +
          '» σε «' +
          statusNames[next] +
          '»;',
      )
    )
      return;
    setSaving(true);
    setError('');
    setMessage('');
    const key = retryKey.current || crypto.randomUUID();
    retryKey.current = key;
    try {
      const response = await fetch('/api/city/activities', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({
          lead_id: selectedLead,
          outcome,
          due_at: due,
          sync: change,
          previous: chosen.status,
          note: note.trim() || null,
        }),
      });
      if (!response.ok) {
        if (response.status === 403) throw new Error('Δεν έχεις δικαίωμα καταχώρισης.');
        if (response.status === 409) {
          retryKey.current = null;
          setSelectedLead('');
          search('');
          await load();
          throw new Error('Η καταχώριση άλλαξε. Έλεγξε το ιστορικό πριν δοκιμάσεις ξανά.');
        }
        throw new Error('Η ενέργεια δεν αποθηκεύτηκε.');
      }
      setLast((await response.json()).id);
      retryKey.current = null;
      setNote('');
      dueAt('');
      setSync(false);
      if (change) {
        search('');
        setSelectedLead('');
      }
      await load();
      setMessage(
        'Η επικοινωνία καταχωρίστηκε για σήμερα.' +
          (change ? ' Ενημερώθηκε και το lead.' : '') +
          (day || source || offset ? ' Τα φίλτρα μπορεί να την κρύβουν.' : ''),
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Σφάλμα καταχώρισης');
    } finally {
      setSaving(false);
    }
  }

  async function undo() {
    if (
      !last ||
      saving ||
      busyId ||
      !confirm(
        'Αναίρεση της τελευταίας καταχώρισης μαζί με την αλλαγή κατάστασης και αρχειοθέτηση του ραντεβού ή της επανάκλησης που δημιούργησε;',
      )
    )
      return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/city/activities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ action: 'undo', id: last }),
      });
      if (!response.ok)
        throw Error(
          response.status === 409
            ? 'Οι εγγραφές άλλαξαν ή πέρασαν 10 λεπτά. Έλεγξε το ιστορικό.'
            : 'Δεν επιβεβαιώθηκε η αναίρεση.',
        );
      setLast(undefined);
      search('');
      setSelectedLead('');
      await load();
      setMessage('Η επικοινωνία αναιρέθηκε.');
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Αποτυχία αναίρεσης.');
    } finally {
      setSaving(false);
    }
  }
  function startEditing(entry: Activity) {
    if (!entry.lead_id || !outcomes.includes(entry.outcome as Outcome)) return;
    setEditingId(entry.id);
    setEditLead(entry.lead_id);
    setEditOutcome(entry.outcome as Outcome);
    setEditNote(entry.note || '');
    setError('');
    setMessage('');
  }

  function messageForError(status: number) {
    if (status === 403) return 'Δεν έχεις δικαίωμα επεξεργασίας ή διαγραφής.';
    if (status === 404) return 'Η ενέργεια δεν υπάρχει πλέον ή δεν είναι επεξεργάσιμη.';
    if (status === 409) return 'Η ενέργεια άλλαξε από άλλο χρήστη. Ανανεώθηκε το ιστορικό.';
    return 'Η αλλαγή δεν αποθηκεύτηκε. Δοκίμασε ξανά.';
  }

  async function saveEdit(entry: Activity) {
    if (saving || busyId || !editLead) return;
    setBusyId(entry.id);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/city/activities/' + encodeURIComponent(entry.id), {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          lead_id: editLead,
          outcome: editOutcome,
          note: editNote.trim() || null,
          version: entry.version,
        }),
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
    } finally {
      setBusyId(null);
    }
  }

  async function removeEntry(entry: Activity) {
    if (saving || busyId) return;
    if (
      !window.confirm(
        'Να διαγραφεί η επικοινωνία; Η κατάσταση του lead και τυχόν ραντεβού ή επανάκληση διατηρούνται.',
      )
    )
      return;
    setBusyId(entry.id);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/city/activities/' + encodeURIComponent(entry.id), {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ version: entry.version }),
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
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <div className="metrics four">
        <div className="metric">
          <span className="eyebrow">Κλήσεις</span>
          <strong>{stats?.calls ?? '—'}</strong>
          <small>Δεν απάντησαν · {stats?.missed ?? '—'}</small>
        </div>
        <div className="metric">
          <span className="eyebrow">Ραντεβού</span>
          <strong>{stats?.booked ?? '—'}</strong>
        </div>
        <div className="metric">
          <span className="eyebrow">SMS / Email</span>
          <strong>{stats?.messages ?? '—'}</strong>
        </div>
        <div className="metric">
          <span className="eyebrow">Αρνήσεις</span>
          <strong>{stats?.declined ?? '—'}</strong>
        </div>
      </div>
      <div className="city-client-actions city-log-filters">
        <label>
          Ημέρα επικοινωνίας
          <CityDateInput
            value={day}
            onValueChange={iso => {
              setDay(iso);
              page(0);
            }}
          />
        </label>
        <button
          type="button"
          className="button button-outline"
          disabled={!stats}
          onClick={() => {
            setDay(stats?.today || '');
            page(0);
          }}
        >
          Σήμερα
        </button>
        <label>
          Πηγή
          <select
            value={source}
            onChange={(e) => {
              setSource(e.target.value);
              page(0);
            }}
          >
            <option value="">Όλες</option>
            {stats?.sources.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={mine}
            onChange={(e) => {
              setMine(e.target.checked);
              page(0);
            }}
          />{' '}
          Μόνο δικές μου
        </label>
        <button
          type="button"
          className="button button-outline"
          onClick={() => {
            setDay('');
            setSource('');
            setMine(false);
            page(0);
          }}
        >
          Όλο το ιστορικό
        </button>
      </div>
      <section className="panel city-quick-log">
        <header>
          <h2>Quick Log</h2>
          <p>
            Οι νέες επικοινωνίες καταχωρίζονται για σήμερα. Τα φίλτρα αφορούν το ιστορικό και τους μετρητές.
          </p>
        </header>
        <div className="panel-body">
          <div className="action-form" style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <input
              aria-label="Αναζήτηση σε όλα τα leads"
              placeholder="Επωνυμία ή τηλέφωνο"
              maxLength={200}
              value={query}
              onChange={(e) => {
                search(e.target.value);
                setSelectedLead('');
                setSync(false);
                retryKey.current = null;
              }}
            />
            <select
              aria-label="Επιλογή Lead"
              value={selectedLead}
              onChange={(event) => {
                retryKey.current = null;
                setSync(false);
                setSelectedLead(event.target.value);
              }}
              style={{ padding: 10, borderRadius: 6, minWidth: 190 }}
            >
              <option value="">Επίλεξε Lead…</option>
              {options.map((lead) => (
                <option key={lead.id} value={lead.id}>
                  {lead.company_name} · {statusNames[lead.status]}
                </option>
              ))}
            </select>
            <label>
              <input
                type="checkbox"
                checked={sync}
                onChange={(e) => {
                  setSync(e.target.checked);
                  retryKey.current = null;
                }}
              />{' '}
              Ενημέρωση κατάστασης lead με επιβεβαίωση
            </label>
            <button
              type="button"
              className="button button-green"
              disabled={!selectedLead || saving || busyId !== null}
              onClick={() => void record('Booked')}
            >
              ✓ Booked
            </button>
            <button
              type="button"
              className="button button-outline"
              disabled={!selectedLead || saving || !!busyId}
              onClick={() => void record('No Answer')}
            >
              Δεν απάντησε
            </button>
            <label>
              Ραντεβού ή επανάκληση, ώρα Αθήνας
              <CityDateInput
                withTime inputRef={dueInput}
                value={due}
                onValueChange={iso => {
                  retryKey.current = null;
                  dueAt(iso);
                }}
              />
            </label>
            <small>
              Με ημερομηνία το Booked δημιουργεί ραντεβού και το «Δεν απάντησε» επανάκληση. Οι επόμενες
              αλλαγές γίνονται στο ημερολόγιο.
            </small>
            <button
              type="button"
              className="button button-amber"
              disabled={!selectedLead || saving || busyId !== null}
              onClick={() => void record('SMS / Email')}
            >
              ✉ SMS / Email
            </button>
            <button
              type="button"
              className="button button-red"
              disabled={!selectedLead || saving || busyId !== null}
              onClick={() => void record('No')}
            >
              × No
            </button>
          </div>
          <label style={{ display: 'block', marginTop: 14, maxWidth: 560 }}>
            Σημείωση (προαιρετική)
            <textarea
              value={note}
              maxLength={1000}
              rows={2}
              onChange={(event) => {
                retryKey.current = null;
                setNote(event.target.value);
              }}
              placeholder="Τι συζητήθηκε;"
              style={{ display: 'block', width: '100%', padding: 10, borderRadius: 6 }}
            />
          </label>
          {last && (
            <button
              type="button"
              className="button button-outline"
              disabled={saving || !!busyId}
              onClick={undo}
            >
              Αναίρεση τελευταίας καταχώρισης (έως 10 λεπτά)
            </button>
          )}
          {message && <p role="status">{message}</p>}
          {error && (
            <p role="alert">
              {error}{' '}
              <button type="button" onClick={() => void load()}>
                Ανανέωση
              </button>
            </p>
          )}
          <div style={{ marginTop: 20 }}>
            <h3>Ιστορικό ενεργειών · {stats?.total ?? '—'}</h3>
            {stats && stats.total > 100 && (
              <div className="city-client-actions">
                <button
                  type="button"
                  className="button button-outline"
                  disabled={!offset || loading}
                  onClick={() => page(offset - 100)}
                >
                  Προηγούμενα
                </button>
                <span>
                  {offset + 1}–{offset + entries.length} από {stats.total}
                </span>
                <button
                  type="button"
                  className="button button-outline"
                  disabled={offset + 100 >= stats.total || loading}
                  onClick={() => page(offset + 100)}
                >
                  Επόμενα
                </button>
              </div>
            )}
            {loading ? (
              <p>Φόρτωση…</p>
            ) : entries.length ? (
              entries.map((entry) => (
                <div className="activity" key={entry.id} style={{ display: 'block', padding: '14px 0' }}>
                  <b>{entry.company_name || 'Lead'}</b> {entry.source}{' '}
                  {entry.display_name && ' · ' + entry.display_name}
                  {entry.work_kind && (
                    <div>
                      {entry.work_kind === 'calendar' ? 'Ραντεβού' : 'Επανάκληση'} ·{' '}
                      {entry.due_at && cityLocalDateTime(entry.due_at)} {entry.work_archived ? '· Αρχείο' : ''}
                    </div>
                  )}
                  <span style={{ display: 'block' }}>
                    {entry.kind === 'status_change'
                      ? 'Αλλαγή κατάστασης: ' + (statusNames[entry.outcome || ''] || entry.outcome || '')
                      : entry.outcome}
                    {entry.note ? <small style={{ display: 'block' }}>{entry.note}</small> : null}
                    <small style={{ display: 'block' }}>
                      {cityTimestamp(entry.occurred_at, true)}
                      {entry.edited_at ? ' · Επεξεργασμένο' : ''}
                    </small>
                  </span>
                  {entry.kind !== 'status_change' && editingId !== entry.id && (
                    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                      <button
                        type="button"
                        className="button button-outline"
                        disabled={saving || busyId !== null}
                        onClick={() => startEditing(entry)}
                      >
                        Επεξεργασία
                      </button>
                      <button
                        type="button"
                        className="button button-red"
                        disabled={saving || busyId !== null}
                        onClick={() => void removeEntry(entry)}
                      >
                        Διαγραφή
                      </button>
                    </div>
                  )}
                  {editingId === entry.id && (
                    <div style={{ display: 'grid', gap: 9, marginTop: 12, maxWidth: 480 }}>
                      <label>
                        Lead
                        <select
                          value={editLead}
                          disabled={busyId !== null}
                          onChange={(event) => setEditLead(event.target.value)}
                          style={{ display: 'block', width: '100%', padding: 8 }}
                        >
                          {entry.lead_id && !leads.some((lead) => lead.id === entry.lead_id) && (
                            <option value={entry.lead_id}>
                              {entry.company_name || 'Lead'} (αρχειοθετημένο)
                            </option>
                          )}
                          {leads.map((lead) => (
                            <option key={lead.id} value={lead.id}>
                              {lead.company_name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Αποτέλεσμα
                        <select
                          value={editOutcome}
                          disabled={busyId !== null}
                          onChange={(event) => setEditOutcome(event.target.value as Outcome)}
                          style={{ display: 'block', width: '100%', padding: 8 }}
                        >
                          {outcomes.map((outcome) => (
                            <option key={outcome}>{outcome}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Σημείωση
                        <textarea
                          rows={2}
                          maxLength={1000}
                          value={editNote}
                          onChange={(event) => setEditNote(event.target.value)}
                          style={{ display: 'block', width: '100%', padding: 8 }}
                        />
                      </label>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          className="button button-green"
                          disabled={busyId !== null}
                          onClick={() => void saveEdit(entry)}
                        >
                          Αποθήκευση
                        </button>
                        <button
                          type="button"
                          className="button button-outline"
                          disabled={busyId !== null}
                          onClick={() => setEditingId(null)}
                        >
                          Ακύρωση
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            ) : (
              <p className="empty">Δεν υπάρχουν ακόμη καταχωρίσεις.</p>
            )}
          </div>
          <p style={{ marginTop: 14, fontSize: 12, opacity: 0.72 }}>
            Οι αυτόματες αλλαγές κατάστασης αποτελούν ιστορικό ελέγχου και δεν τροποποιούνται. Οι διαγραμμένες
            καταχωρίσεις αφαιρούνται από την προβολή, αλλά διατηρείται εσωτερικό ίχνος ελέγχου.
          </p>
        </div>
      </section>
    </>
  );
}

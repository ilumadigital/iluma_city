'use client';
import {CityEditor} from './city-editor';
import {DeleteRecord} from './city-delete-record';
import {useLiveVersion} from './city-live';
import { useState, useEffect, type FormEvent } from 'react';
import Link from 'next/link';
import {InvoiceCard,invoiceLane,useInvoiceTasks} from './city-office';
import { ProjectMoney } from './city-project-money';
import {
  closed,
  names,
  stages,
  workPeriod,
  meetingStage,
  type WorkItem,
  type WorkList,
} from '@/lib/city-work-fields';

const url = '/api/city/work';
type Hit = { id: string; name: string; kind: string };
type History = { at: string; version: number; display_name: string | null; snapshot: WorkItem };
const when = (date: string) => date.slice(0, 10).split('-').reverse().join('/') + ' ' + date.slice(11, 16);
export function WorkLookup({
  type,
  value,
  onPick,
}: {
  type: 'lead' | 'client';
  value: string;
  onPick: (hit: Hit | null) => void;
}) {
  const [q, setQ] = useState(''),
    [hits, setHits] = useState<Hit[]>([]);
  const liveRevision=useLiveVersion('clients leads');
  useEffect(() => {
    setHits([]);
    if (!q.trim()) return;
    const abort = new AbortController();
    const t = setTimeout(() => {
      void fetch(url + '?type=' + type + '&q=' + encodeURIComponent(q), {
        signal: abort.signal,
        cache: 'no-store',
      })
        .then((r) => r.json())
        .then((r) => {
          if (!abort.signal.aborted) setHits(r.matches || []);
        })
        .catch(() => {});
    }, 250);
    return () => {
      clearTimeout(t);
      abort.abort();
    };
  }, [liveRevision,q, type]);
  return (
    <div>
      <label>
        {type === 'lead' ? 'Lead' : 'Πελάτης'}
        {value ? (
          <button type="button" className="button button-outline" onClick={() => onPick(null)}>
            {value} ×
          </button>
        ) : (
          <input value={q} placeholder="Αναζήτηση ονόματος" onChange={(e) => setQ(e.target.value)} />
        )}
      </label>
      {hits.map((h) => (
        <button
          type="button"
          className="button button-outline"
          key={h.id}
          onClick={() => {
            onPick(h);
            setQ('');
          }}
        >
          {h.name}
        </button>
      ))}
    </div>
  );
}

export function CityWork({ mode }: { mode: string }) {
  const [data, setData] = useState<WorkList>();
  const [removing, remove] = useState<WorkItem>();
  const [removeError, removalError] = useState('');
  const [removed, notice] = useState('');
  async function deleteMeeting(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!removing || busy) return;
    const form=new FormData(e.currentTarget);
    const google=form.has('google');
    setBusy(true);removalError('');
    try {
      const result=await fetch('/api/city/calendar/month',{
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'remove',kind:'calendar',id:removing.id,version:removing.version,
          google,reason:String(form.get('reason')||'').trim()})
      });
      const response=await result.json();
      if(!result.ok) throw Error(response.error||'Η διαγραφή απέτυχε.');
      notice(response.pending?'Διαγράφηκε από το CRM. Δοκίμασε ξανά τη διαγραφή Google στην καρτέλα Μήνας.':
        google?'Διαγράφηκε από το CRM και το Google Calendar.':'Το συμβάν διαγράφηκε από το CRM.');
      remove(undefined);
      tick(n=>n+1);
      window.dispatchEvent(new Event('city-refresh'));
    } catch (issue) {removalError(issue instanceof Error? issue.message : 'Η διαγραφή δεν επιβεβαιώθηκε.')}
    finally {setBusy(false)}
  }
  const [archive, setArchive] = useState(false),
    [mine, setMine] = useState(false);
  const [refresh, tick] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [draft, setDraft] = useState<WorkItem | null>(null);
  const [q, setQ] = useState(''),
    [day, setDay] = useState('');
  const [period, setPeriod] = useState('day'),
    [category, setCategory] = useState(''),
    [status, setStatus] = useState('');
  const [allHome, setAllHome] = useState(false);
  const [history, setHistory] = useState<History[]>([]);
  const home = mode === 'home',
    kanban = ['board', 'ideas', 'to-do'].includes(mode);
  const listRevision=useLiveVersion('work leads clients proposals agreements payments');
  useEffect(() => {
    const a = new AbortController();
    setError('');
    void fetch(url + '?mode=' + mode + '&archive=' + Number(archive), { signal: a.signal, cache: 'no-store' })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw Error(body.error);
        if (a.signal.aborted) return;
        setData(body);
      })
      .catch((e) => {
        if (!a.signal.aborted) setError(e.message);
      });
    return () => a.abort();
  }, [listRevision,mode, archive, refresh]);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('archived') === '1') setArchive(true);
    if (params.get('find')) setQ(params.get('find') || '');
    if (params.get('lead') && mode==='calendar')
      create(params.get('lead'), params.get('name') || 'Lead');
  }, [mode]);
  const historyRevision=useLiveVersion('work');
  useEffect(() => {
    setHistory([]);
    if (!draft?.version) return;
    const a = new AbortController();
    void fetch(url + '?history=' + draft.id, { signal: a.signal })
      .then((r) => r.json())
      .then((x) => {
        if (!a.signal.aborted) setHistory(x.history || []);
      })
      .catch(() => {});
    return () => a.abort();
  }, [historyRevision,draft?.id, draft?.version]);
  function create(lead: string | null = null, name = '') {
    setDraft({
      id: crypto.randomUUID(),
      title: name,
      kind: mode,
      notes: '',
      category,
      priority: 2,
      stage: stages[mode][0],
      client_id: null,
      lead_id: lead,
      assignee: null,
      version: 0,
      archived: false,
      due_at: null,
      client_name: null,
      company_name: name,
      phone: null,
    });
  }
  async function save(item: unknown) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item),
      });
      const body = await r.json();
      if (!r.ok) throw Error(body.error);
      setDraft(null);
      tick((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Αποτυχία αποθήκευσης.');
    } finally {
      setBusy(false);
    }
  }
  const edit = data?.editable && !home;
  const profile = data?.profiles.find((p) => p.user_id === data.actor);
  const categories = [...new Set((data?.items || []).map((r) => r.category).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, 'el'),
  );
  const [start, end] = workPeriod(day, period);
  const inPeriod = (r: WorkItem) =>
    !day || Boolean(r.due_at && r.due_at.slice(0, 10) >= start && r.due_at.slice(0, 10) <= end);
  const visibleStatus = (r: WorkItem) =>
    !status ||
    (status === 'late'
      ? !!r.due_at && !!data && r.due_at.slice(0, 10) < data.today && !closed(r)
      : r.stage === status);
  const rows = (data?.items || []).filter(
    (r) =>
      (!home || !closed(r)) &&
      (!mine || r.assignee === data?.actor) &&
      inPeriod(r) &&
      visibleStatus(r) &&
      (!category || category === r.category) &&
      [r.title, r.notes, r.category, r.company_name, r.client_name, r.stage]
        .join(' ')
        .toLocaleLowerCase('el')
        .includes(q.trim().toLocaleLowerCase('el')),
  );
  const invoices=useInvoiceTasks(mode==='to-do',refresh);
  const tasks=invoices.tasks.filter(t=>!archive&&!mine&&!category&&
    (!day||(t.received_on>=start&&t.received_on<=end))&&
    ['Έκδοση τιμολογίου',t.name,t.reason,t.vat_number,invoiceLane(t)].join(' ').toLocaleLowerCase('el').includes(q.trim().toLocaleLowerCase('el')));
  const canMove = kanban && edit && !archive && !busy && !draft;
  function move(r: WorkItem, target: number) {
    if (!canMove || !data) return;
    const lane = rows.filter((x) => x.stage === r.stage);
    const from = lane.indexOf(r);
    if (from < 0 || target === from || target < 0 || target >= lane.length) return;
    const visible = new Set(lane.map((x) => x.id));
    lane.splice(from, 1);
    lane.splice(target, 0, r);
    let i = 0;
    const order = data.items
      .filter((x) => x.stage === r.stage)
      .map((x) => (visible.has(x.id) ? lane[i++] : x))
      .map(({ id, version }) => ({ id, version }));
    void save({ action: 'order', kind: mode, stage: r.stage, order });
  }
  const card = (r: WorkItem) => {
    const lane = kanban ? rows.filter((x) => x.stage === r.stage) : [];
    const orphan=r.kind==='calendar' && r.lead_id && !r.company_name;
    const idx = lane.indexOf(r);
    const overdue = data && r.due_at && r.due_at.slice(0, 10) < data.today && !closed(r);
    const who = data?.profiles.find((p) => p.user_id === r.assignee);
    return (
      <article
        className="work-card"
        key={r.id}
        draggable={Boolean(canMove)}
        onDragOver={(e) => {
          if (canMove) e.preventDefault();
        }}
        onDrop={(e) => {
          if (!canMove) return;
          const source = lane.find((x) => x.id === e.dataTransfer.getData('text/plain'));
          if (source) {
            e.preventDefault();
            e.stopPropagation();
            move(source, idx);
          }
        }}
        onDragStart={(e) => e.dataTransfer.setData('text/plain', r.id)}
      >
        <div>
          <strong>{r.title}</strong> {r.accepted&&<b style={{color:"#16945b"}}>✓ Αποδεκτή προσφορά</b>} {r.priority === 1 && <span className="badge badge-red">Επείγον</span>}
        </div>
        <small>
          {!kanban && names[r.kind] + ' · ' + r.stage + ' '}
          {r.category} {who && ' · ' + who.display_name}
        </small>
        {r.due_at && (
          <div className={overdue ? 'tone-red' : ''}>
            {overdue ? 'Εκπρόθεσμο · ' : ''}
            {when(r.due_at)}
          </div>
        )}
        {r.client_id && <Link href={'/clients/' + r.client_id}>{r.client_name || 'Πελάτης'}</Link>}
        {r.money && r.client_id && <ProjectMoney card={r} save={save} disabled={busy || !!draft} />}
        {r.lead_id && (
          <div>
            {r.company_name || (r.kind==='calendar'?'Χωρίς ενεργό lead':'')} {r.phone && <a href={'tel:' + r.phone.replace(/[^+0-9]/g, '')}>{r.phone}</a>}
          </div>
        )}
        {r.notes && (
          <details>
            <summary>Σημειώσεις</summary>
            <p style={{ whiteSpace: 'pre-wrap' }}>{r.notes}</p>
          </details>
        )}
        {r.card_id && (
          <Link
            href={
              '/board?find=' + encodeURIComponent(r.card_title || '') + (r.card_archived ? '&archived=1' : '')
            }
          >
            Κάρτα έργου · {r.card_stage}
            {r.card_archived ? ' · Αρχείο' : ''}
          </Link>
        )}
        {edit && !archive && !orphan && r.kind === 'calendar' && !r.card_id && meetingStage(r.stage) && (
          <button
            className="button button-outline"
            disabled={busy || !!draft}
            onClick={() => {
              if (
                confirm(
                  'Δημιουργία κάρτας στο στάδιο «' +
                    meetingStage(r.stage) +
                    '» με αντίγραφο των στοιχείων του ραντεβού;',
                )
              )
                void save({ action: 'meeting-card', id: r.id, version: r.version });
            }}
          >
            Δημιουργία κάρτας έργου
          </button>
        )}
        {home ? (
          <Link href={'/' + r.kind + '?find=' + encodeURIComponent(r.title)}>Άνοιγμα</Link>
        ) : (
          edit && (
            <div className="city-client-actions">
              {!archive && lane.length > 1 && (
                <>
                  <button
                    className="button button-outline"
                    disabled={!canMove || idx === 0}
                    aria-label={'Πάνω · ' + r.title}
                    onClick={() => move(r, idx - 1)}
                  >
                    ↑
                  </button>
                  <button
                    className="button button-outline"
                    disabled={!canMove || idx === lane.length - 1}
                    aria-label={'Κάτω · ' + r.title}
                    onClick={() => move(r, idx + 1)}
                  >
                    ↓
                  </button>
                </>
              )}
              {!archive && !orphan && (
                <>
                  <select
                    aria-label={'Στάδιο ' + r.title}
                    value={r.stage}
                    disabled={busy}
                    onChange={(e) => save({ ...r, stage: e.target.value })}
                  >
                    {stages[r.kind].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                  <button className="button button-outline" disabled={busy} onClick={() => setDraft(r)}>
                    Επεξεργασία
                  </button>
                </>
              )}
              {!orphan&&<button
                className="button button-outline"
                disabled={busy}
                onClick={() => {
                  if (archive || confirm('Μεταφορά στο αρχείο;')) void save({ ...r, archived: !archive });
                }}
              >
                {archive ? 'Επαναφορά' : 'Αρχείο'}
              </button>}
              {r.kind==='calendar' && data?.canRemoveCalendar && <button type="button" className="button button-red" disabled={busy||!!draft}
                onClick={()=>{notice('');setError('');removalError('');remove(r)}}>Διαγραφή συμβάντος</button>}
              {r.kind==='to-do' && <DeleteRecord kind="todo" id={r.id} version={r.version}
                title={r.title} disabled={busy} onDeleted={()=>tick(n=>n+1)}/>}
            </div>
          )
        )}
      </article>
    );
  };
  function profileForm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void save({ ...Object.fromEntries(new FormData(e.currentTarget)), action: 'profile' });
  }
  return (
    <section className="panel city-work">
      <header>
        <h2>{home ? 'Σήμερα και επείγοντα' : names[mode]}</h2>
      </header>
      <div className="panel-body city-financial">
        {removing&&<CityEditor title="Διαγραφή συμβάντος" busy={busy} error={removeError} dismiss={()=>remove(undefined)}>
          <form onSubmit={deleteMeeting} className="out-compose">
            <strong>{removing.title}{removing.due_at?' · '+when(removing.due_at):''}</strong>
            <label>Αιτιολογία διαγραφής<input name="reason" maxLength={500} required pattern=".*\S.*" /></label>
            {removing.calendarLinked&&<label className="agenda-check"><input name="google" type="checkbox"/>
              Διαγραφή και από το Google Calendar</label>}
            <button type="submit" className="button button-red" disabled={busy}>{busy?'Διαγραφή…':'Επιβεβαίωση διαγραφής'}</button>
          </form>
        </CityEditor>}
        {removed&&<p role="status">{removed}</p>}
        {error && <p role="alert">{error}</p>}
        {!data && !error && <p role="status">Ανάκτηση…</p>}
        {data && home && (
          <p>
            Κλήσεις σήμερα · {data.calls}
            {data.target ? ' / ' + data.target : ''} · {rows.length} εκκρεμότητες
          </p>
        )}
        <div className="city-client-actions">
          {!home && (
            <>
              <input
                aria-label="Αναζήτηση"
                placeholder="Αναζήτηση"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              {(mode === 'calendar') && (
                <>
                  <label>
                    Περίοδος
                    <select
                      value={period}
                      onChange={(e) => {
                        setPeriod(e.target.value);
                        if (!day) setDay(data?.today || '');
                      }}
                    >
                      <option value="day">Ημέρα</option>
                      <option value="week">Εβδομάδα</option>
                      <option value="month">Μήνας</option>
                    </select>
                  </label>
                  <label>
                    Κατάσταση
                    <select value={status} onChange={(e) => setStatus(e.target.value)}>
                      <option value="">Όλες</option>
                      <option value="late">Εκπρόθεσμα</option>
                      {stages[mode].map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              {(categories.length > 0 || category) && (
                <label>
                  Κατηγορία
                  <select value={category} onChange={(e) => setCategory(e.target.value)}>
                    <option value="">Όλες</option>
                    {[...new Set([...categories, category].filter(Boolean))].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                Ημερομηνία <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
              </label>
              {day && (
                <button className="button button-outline" onClick={() => setDay('')}>
                  Όλες οι ημερομηνίες
                </button>
              )}
              <label>
                <input
                  type="checkbox"
                  checked={archive}
                  onChange={(e) => {
                    setArchive(e.target.checked);
                    setData(undefined);
                    setDraft(null);
                  }}
                />{' '}
                Αρχείο
              </label>
            </>
          )}
          <label>
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Ανατεθειμένα
            σε μένα
          </label>
          {edit && !archive && (
            <button className="button button-green" disabled={busy || !!draft} onClick={() => create()}>
              + Νέα εγγραφή
            </button>
          )}
          <button
            className="button button-outline"
            onClick={() => {
              setDraft(null);
              tick((n) => n + 1);
            }}
          >
            Ανανέωση
          </button>
        </div>
        {data && mode==='calendar' && (
          <p role="status">
            {day
              ? start.split('-').reverse().join('/') +
                (end === start ? '' : ' – ' + end.split('-').reverse().join('/'))
              : 'Όλες οι ημερομηνίες'}{' '}
            · {rows.length} εγγραφές ·{' '}
            {stages[mode]
              .map((s) => s + ' ' + rows.filter((r) => r.kind === mode && r.stage === s).length)
              .join(' · ')}
          </p>
        )}
        {edit && (
          <details>
            <summary>Το όνομά μου στις αναθέσεις και ο στόχος κλήσεων</summary>
            <form onSubmit={profileForm} key={refresh}>
              <label>
                Όνομα
                <input name="name" required maxLength={100} defaultValue={profile?.display_name} />
              </label>
              <label>
                Κλήσεις ανά ημέρα
                <input name="target" type="number" min={0} max={1000} defaultValue={data?.target} />
              </label>
              <button className="button button-outline" disabled={busy}>
                Αποθήκευση
              </button>
            </form>
          </details>
        )}
        {edit && draft && (
          <form
            key={draft.id}
            onSubmit={(e) => {
              e.preventDefault();
              void save(draft);
            }}
          >
            <fieldset disabled={busy}>
              <legend>{names[draft.kind]}</legend>
              <div className="city-financial-form">
                <label>
                  Τίτλος
                  <input
                    required
                    maxLength={160}
                    value={draft.title}
                    onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  />
                </label>
                <datalist id="work-categories">
                  {categories.map((s) => (
                    <option value={s} key={s} />
                  ))}
                </datalist>
                <label>
                  Κατηγορία
                  <input
                    list="work-categories"
                    maxLength={80}
                    value={draft.category}
                    onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                  />
                </label>
                <label>
                  Στάδιο
                  <select value={draft.stage} onChange={(e) => setDraft({ ...draft, stage: e.target.value })}>
                    {stages[draft.kind].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Προτεραιότητα
                  <select
                    value={draft.priority}
                    onChange={(e) => setDraft({ ...draft, priority: Number(e.target.value) })}
                  >
                    <option value={1}>Υψηλή</option>
                    <option value={2}>Κανονική</option>
                    <option value={3}>Χαμηλή</option>
                  </select>
                </label>
                <label>
                  Ημερομηνία και ώρα Αθήνας
                  <input
                    type="datetime-local"
                    required={draft.kind==='calendar'}
                    value={draft.due_at || ''}
                    onChange={(e) => setDraft({ ...draft, due_at: e.target.value || null })}
                  />
                </label>
                <label>
                  Ανάθεση
                  <select
                    value={draft.assignee || ''}
                    onChange={(e) => setDraft({ ...draft, assignee: e.target.value || null })}
                  >
                    <option value="">Χωρίς ανάθεση</option>
                    {data?.profiles.map((p) => (
                      <option key={p.user_id} value={p.user_id}>
                        {p.display_name}
                      </option>
                    ))}
                  </select>
                </label>
                <WorkLookup
                  type="client"
                  value={draft.client_name || ''}
                  onPick={(h) =>
                    setDraft({ ...draft, client_id: h?.id || null, client_name: h?.name || null })
                  }
                />
                <WorkLookup
                  type="lead"
                  value={draft.company_name || ''}
                  onPick={(h) =>
                    setDraft({ ...draft, lead_id: h?.id || null, company_name: h?.name || null })
                  }
                />
                <label>
                  Σημειώσεις
                  <textarea
                    maxLength={3000}
                    value={draft.notes}
                    onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                  />
                </label>
              </div>
              <button className="button button-green">Αποθήκευση</button>{' '}
              <button type="button" className="button button-outline" onClick={() => setDraft(null)}>
                Ακύρωση
              </button>
            </fieldset>
            {history.length > 0 && (
              <details>
                <summary>Ιστορικό αλλαγών</summary>
                {history.map((h) => (
                  <p key={h.version}>
                    {new Date(h.at).toLocaleString('el-GR', { timeZone: 'Europe/Athens' })} ·{' '}
                    {h.display_name || 'Ομάδα'} · {h.snapshot.title} · {h.snapshot.stage}{' '}
                    {h.snapshot.archived ? '· Αρχείο' : ''}
                  </p>
                ))}
              </details>
            )}
          </form>
        )}
        {invoices.error&&<p role="alert">{invoices.error}</p>}
        {data && !tasks.length && !rows.length && <p>Δεν υπάρχουν εγγραφές σε αυτή την προβολή.</p>}
        {kanban ? (
          <div className={mode==='to-do'?'work-lanes todo-lanes':'work-lanes'}>
            {stages[mode].map((stage) => (
              <section
                key={stage}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const r = rows.find((x) => x.id === e.dataTransfer.getData('text/plain'));
                  if (r && r.stage !== stage && canMove) void save({ ...r, stage });
                }}
              >
                <h3>
                  {stage} · {rows.filter((r) => r.stage === stage).length+tasks.filter(t=>invoiceLane(t)===stage).length}
                </h3>
                {tasks.filter(t=>invoiceLane(t)===stage).map(t=><InvoiceCard key={t.target} task={t} reload={()=>tick(n=>n+1)}/>)}
                {rows.filter((r) => r.stage === stage).map(card)}
              </section>
            ))}
          </div>
        ) : (
          <div className="work-list">{rows.slice(0, home && !allHome ? 8 : rows.length).map(card)}</div>
        )}
        {home && rows.length > 8 && (
          <button className="button button-outline" onClick={() => setAllHome(!allHome)}>
            {allHome ? 'Λιγότερα' : 'Όλες οι εκκρεμότητες (' + rows.length + ')'}
          </button>
        )}
      </div>
    </section>
  );
}

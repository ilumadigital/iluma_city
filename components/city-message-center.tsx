'use client';
import { cityTimestamp } from '@/lib/city-dates';
import { useEffect, useRef, useState } from 'react';
import { EntryDialog } from './city-entry-dialog';
import { choices, templateCopy } from '@/lib/city-message-templates';
import { TemplateFields } from './city-template-fields';
import { athensDay } from '@/lib/city-live-fields';
import { CityEditor } from './city-editor';
import { CitySymbol } from './city-symbol';
import { compactGreek, gsmLimit, smsMeter } from '@/lib/city-bulker';
import { type Channel, type Draft, type Person, type Preview, type Report } from '@/lib/city-message-fields';

type Target = {
  source: Person['source'];
  id: string;
  name: string;
  channel: Channel;
  address: string;
  firstContact?: boolean;
};
const endpoint = '/api/city/messages';
const audiences = { clients: 'Πελάτες', leads: 'Leads', all: 'Όλοι', single: 'Ατομική' };
const channels = { sms: 'SMS', email: 'Email' };
async function request(data?: unknown, id?: string) {
  const response = await fetch(endpoint + (id ? '?id=' + id : ''), {
    cache: 'no-store',
    ...(data
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
      : {}),
  });
  const value = await response.json();
  if (!response.ok) throw Error(value.error || 'Δεν ήταν δυνατή η επικοινωνία με το CRM.');
  return value;
}
function History({ id }: { id?: string }) {
  const [rows, set] = useState<Report[]>([]);
  const [error, fail] = useState('');
  const [rev, update] = useState(0);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const data = (await request(undefined, id)) as Report[];
        if (!active) return;
        set(data);
        fail('');
        if (data.some((r) => r.pending)) timer = setTimeout(load, 4000);
      } catch (e) {
        if (active) fail((e as Error).message);
      }
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [id, rev]);
  async function stop(row: Report) {
    if (!window.confirm('Να ακυρωθούν οι αποστολές που δεν έχουν ξεκινήσει;')) return;
    try {
      await request({ action: 'stop', id: row.id });
      update((i) => i + 1);
    } catch (e) {
      fail((e as Error).message);
    }
  }
  return (
    <div className="out-history">
      <div className="out-row">
        <h3>{id ? 'Κατάσταση αποστολής' : 'Πρόσφατες αποστολές'}</h3>
        <button type="button" className="button button-outline" onClick={() => update((i) => i + 1)}>
          Ανανέωση
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!rows.length && !error && <small>{id ? 'Ενημέρωση…' : 'Δεν υπάρχουν ακόμη αποστολές.'}</small>}
      {rows.map((r) => (
        <article key={r.id}>
          <strong>
            {channels[r.channel]} · {audiences[r.audience]} · {r.total}
          </strong>
          <small>{cityTimestamp(r.created_at, true)}</small>
          <div role="status">
            Αποδεκτά από πάροχο <b>{r.accepted}</b>
            {r.pending > 0 && ' · Σε αναμονή ' + r.pending}
            {r.skipped > 0 && ' · Παραλείφθηκαν ' + r.skipped}
            {r.failed > 0 && ' · Αποτυχίες ' + r.failed}
            {r.unknown > 0 && ' · Αβέβαια ' + r.unknown}
          </div>
          {r.reason && <small>{r.reason}</small>}
          {r.pending > 0 && (
            <button type="button" className="button button-outline" onClick={() => void stop(r)}>
              Διακοπή ουράς
            </button>
          )}
        </article>
      ))}
    </div>
  );
}
function Composer({
  target,
  onSent,
  onBusy,
}: {
  target?: Target;
  onBusy?: (busy: boolean) => void;
  onSent?: (id: string) => void;
}) {
  const channel = target?.channel ?? 'email';
  const initial = target?.source === 'lead' ? (target.firstContact ? 'initial' : 'missed') : undefined;
  type Copy = Pick<Draft, 'subject' | 'body' | 'values'>;
  const copies = useRef(new Map<string, Copy>());
  const lastTemplate = useRef(initial);
  const [draft, set] = useState<Draft>({
    channel,
    audience: target ? 'single' : 'clients',
    compact: true,
    id: target?.id,
    source: target?.source,
    address: target?.address,
    template: initial,
    ...templateCopy(initial, channel),
  });
  const available = choices(draft.audience, draft.source);
  const [preview, review] = useState<Preview>();
  const [busy, lock] = useState(false);
  const [approved, confirm] = useState(false);
  const [error, fail] = useState('');
  const [sent, done] = useState('');
  const [sample, index] = useState(0);
  const text = useRef<HTMLTextAreaElement>(null);
  const reviewPane = useRef<HTMLElement>(null);
  useEffect(() => {
    if (preview) {
      reviewPane.current?.focus({ preventScroll: true });
      reviewPane.current?.scrollIntoView({ block: 'start' });
    }
  }, [preview]);
  const key = useRef('');
  const sms = draft.channel === 'sms';
  const update = (patch: Partial<Draft>) => {
    set((d) => ({ ...d, ...patch }));
    review(undefined);
    confirm(false);
    fail('');
    index(0);
    key.current = '';
  };
  function switchCopy(template?: string, channel = draft.channel, audience = draft.audience) {
    if (template === draft.template && channel === draft.channel && audience === draft.audience) return;
    const { subject, body, values } = draft;
    copies.current.set(draft.channel + ':' + draft.template, { subject, body, values });
    if (template && template !== 'select' && !choices(audience, draft.source).some((t) => t.id === template))
      template = 'select';
    if (template && template !== 'select') lastTemplate.current = template;
    const cached = copies.current.get(channel + ':' + template);
    const fields = template === draft.template && !!template ? values : cached?.values;
    update({
      template,
      channel,
      audience,
      ...(cached ?? templateCopy(template, channel)),
      values: fields ?? (template === 'reminder' ? { date: athensDay(new Date()) } : undefined),
    });
  }
  function insert(marker: string) {
    const el = text.current;
    if (!el) return;
    const start = el.selectionStart;
    update({ body: el.value.slice(0, start) + marker + el.value.slice(el.selectionEnd) });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + marker.length, start + marker.length);
    });
  }
  async function inspect() {
    if (busy) return;
    lock(true);
    onBusy?.(true);
    fail('');
    try {
      review(await request({ action: 'preview', draft }));
      key.current = crypto.randomUUID();
      index(0);
      confirm(false);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      lock(false);
      onBusy?.(false);
    }
  }
  async function send() {
    if (!approved || busy || !preview || preview.issue || !key.current) return;
    lock(true);
    onBusy?.(true);
    fail('');
    try {
      const result = await request({
        action: 'send',
        id: key.current,
        draft,
        digest: preview.digest,
        confirm: true,
      });
      done(result.id);
      onSent?.(result.id);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      lock(false);
      onBusy?.(false);
    }
  }
  if (sent)
    return (
      <div className="out-compose">
        <History id={sent} />
        {!target && (
          <button
            className="button button-outline"
            onClick={() => {
              done('');
              copies.current.clear();
              lastTemplate.current = undefined;
              update({ body: '', subject: '', template: undefined, values: undefined });
            }}
          >
            Νέο μήνυμα
          </button>
        )}
      </div>
    );
  const example = preview?.sample[sample];
  return (
    <div className="out-compose">
      <fieldset disabled={busy}>
        {!target && (
          <>
            <div className="out-choice">
              {(['email', 'sms'] as const).map((c) => (
                <button
                  type="button"
                  key={c}
                  aria-pressed={draft.channel === c}
                  onClick={() => switchCopy(draft.template, c)}
                >
                  <CitySymbol name={c === 'email' ? 'envelope' : 'chat'} />
                  {channels[c]}
                </button>
              ))}
            </div>
            <label>Παραλήπτες</label>
            <div className="out-choice">
              {(['clients', 'leads', 'all'] as const).map((a) => (
                <button
                  key={a}
                  type="button"
                  aria-pressed={draft.audience === a}
                  onClick={() => switchCopy(draft.template, draft.channel, a)}
                >
                  {audiences[a]}
                </button>
              ))}
            </div>
            <small>
              Εξαιρούνται διαγραμμένοι, αποκλεισμένοι και άκυρα leads. Κάθε διεύθυνση ή κινητό μετρά μία φορά.
              Τα leads που έγιναν πελάτες περιλαμβάνονται στους πελάτες.
            </small>
          </>
        )}
        {target && (
          <label>
            {sms ? 'Κινητό' : 'Email παραλήπτη'}
            <input
              type={sms ? 'tel' : 'email'}
              value={draft.address}
              placeholder={sms ? '+30 69…' : 'name@example.gr'}
              maxLength={sms ? 60 : 254}
              onChange={(e) => update({ address: e.target.value })}
            />
            <small>Μπορείς να αλλάξεις τον παραλήπτη μόνο για αυτή την αποστολή.</small>
          </label>
        )}
        <div className="out-choice" role="group" aria-label="Σύνταξη μηνύματος">
          <button type="button" aria-pressed={!draft.template} onClick={() => switchCopy()}>
            Δικό μου μήνυμα
          </button>
          <button
            type="button"
            aria-pressed={!!draft.template}
            onClick={() => switchCopy(draft.template || lastTemplate.current || 'select')}
          >
            Πρότυπα
          </button>
        </div>
        {draft.template && (
          <>
            <label>
              Πρότυπο {channels[draft.channel]}
              <select value={draft.template} onChange={(e) => switchCopy(e.target.value)}>
                <option value="select">Επίλεξε πρότυπο</option>
                {available.map((t) => (
                  <option value={t.id} key={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </label>
            {draft.template === 'feedback' && !target && (
              <small>
                Το μήνυμα θα πάει σε όλους τους επιλέξιμους πελάτες, ακόμη κι αν η συνεργασία είναι σε
                εξέλιξη.
              </small>
            )}
            <TemplateFields key={draft.template} draft={draft} change={(values) => update({ values })} />
          </>
        )}
        {draft.template !== 'select' && (
          <>
            {!sms && (
              <label>
                Θέμα email
                <input
                  maxLength={160}
                  value={draft.subject}
                  onChange={(e) => update({ subject: e.target.value })}
                  placeholder="Το θέμα του μηνύματος"
                />
              </label>
            )}
            <label>
              Μήνυμα
              <textarea
                ref={text}
                value={draft.body}
                maxLength={4000}
                rows={sms ? 5 : 7}
                placeholder="Γεια σας {name}, …"
                onChange={(e) => update({ body: e.target.value })}
              />
            </label>
            <div className="out-tokens">
              {['{name}', '{company}', '{phone}', '{email}'].map((m) => (
                <button type="button" key={m} onClick={() => insert(m)}>
                  {m}
                </button>
              ))}
            </div>
            {sms ? (
              <>
                <small>Αποστολέας ILUMA · Bulker · Έως {gsmLimit} θέσεις GSM-7 σε 1 SMS</small>
                {!preview && (
                  <small aria-live="polite">
                    {/[{}]|https?:|iluma\.gr\//i.test(draft.body)
                      ? 'Η προεπισκόπηση υπολογίζει το τελικό μήκος με τα στοιχεία κάθε παραλήπτη και τα σύντομα link.'
                      : smsMeter(draft.compact ? compactGreek(draft.body.trim()) : draft.body.trim())}
                  </small>
                )}
                <label className="agenda-check">
                  <input
                    type="checkbox"
                    checked={!!draft.compact}
                    onChange={(e) => update({ compact: e.target.checked })}
                  />
                  Μετατροπή ελληνικών σε κεφαλαία GSM-7
                </label>
              </>
            ) : (
              <small>Πρότυπο ILUMA Digital Agency · Απαντήσεις στο sales@iluma.gr · **έντονα**</small>
            )}
            <button
              type="button"
              className="button button-green"
              onClick={() => void inspect()}
              disabled={
                !draft.body.trim() || (!sms && !draft.subject.trim()) || (!!target && !draft.address?.trim())
              }
            >
              {busy ? 'Επεξεργασία…' : 'Προεπισκόπηση'}
            </button>
          </>
        )}
        {preview && (
          <section className="out-review" ref={reviewPane} tabIndex={-1} aria-label="Προεπισκόπηση μηνύματος">
            <strong>
              {preview.count} {preview.count === 1 ? 'παραλήπτης' : 'παραλήπτες'}
              {sms ? ' · ' + preview.parts + ' SMS συνολικά' : ''}
            </strong>
            {!target && (
              <small>
                Διπλότυπα {preview.duplicates} · Αποκλεισμένα {preview.blocked} · Χωρίς κατάλληλα στοιχεία{' '}
                {preview.skipped}
              </small>
            )}
            {preview.issue && <p role="alert">{preview.issue}</p>}
            {example && (
              <>
                {preview.sample.length > 1 && (
                  <label>
                    Δείγμα παραληπτών
                    <select value={sample} onChange={(e) => index(Number(e.target.value))}>
                      {preview.sample.map((p, i) => (
                        <option value={i} key={i}>
                          {p.name} · {p.address}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <small>
                  {example.address}
                  {sms ? ' · ' + example.parts + ' SMS' : ''}
                </small>
                {!sms && <b>{example.subject}</b>}
                {!sms ? (
                  <iframe title="Προεπισκόπηση email" sandbox="" srcDoc={preview.html?.[sample]} />
                ) : (
                  <>
                    <p className="out-bubble">{example.body}</p>
                    <small>{smsMeter(example.body, false)}</small>
                  </>
                )}
                {!preview.issue && (
                  <>
                    <label className="agenda-check">
                      <input type="checkbox" checked={approved} onChange={(e) => confirm(e.target.checked)} />
                      {target
                        ? 'Επιβεβαιώνω τον παραλήπτη και το μήνυμα.'
                        : 'Έλεγξα το κοινό και έχω άδεια να επικοινωνήσω με τους παραλήπτες.'}
                    </label>
                    <button
                      type="button"
                      className="button button-green"
                      disabled={!approved}
                      onClick={() => void send()}
                    >
                      Αποστολή {channels[draft.channel]} · {preview.count}
                    </button>
                  </>
                )}
              </>
            )}
          </section>
        )}
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
export function DirectMessage({ target, close }: { target: Target; close: () => void }) {
  const [busy, setBusy] = useState(false);
  if (target.firstContact) {
    return (
      <EntryDialog title={channels[target.channel] + ' · ' + target.name} busy={busy} close={close}>
        <div className="lead-email">
          <Composer target={target} onBusy={setBusy} />
        </div>
      </EntryDialog>
    );
  }
  return (
    <CityEditor title={channels[target.channel] + ' · ' + target.name} busy={busy} dismiss={close} error="">
      <Composer target={target} onBusy={setBusy} />
    </CityEditor>
  );
}
export function MessageCenter() {
  const [batch, track] = useState('');
  return (
    <div className="out-workspace">
      <section className="msg-box">
        <div className="msg-title">
          <span>
            <CitySymbol name="envelope" />
          </span>
          <div>
            <h2>Νέα μαζική αποστολή</h2>
            <small>Προσωπικό μήνυμα για κάθε παραλήπτη</small>
          </div>
        </div>
        <Composer onSent={track} />
      </section>
      <section className="msg-box">
        <History key={batch} />
      </section>
    </div>
  );
}

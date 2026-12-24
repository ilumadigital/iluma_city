'use client';
import { useEffect, useRef, useState } from 'react';
import { useLiveVersion } from './city-live';
import {
  limits, samplePush, scenarios, standardTemplate, templateIssue,
  type PushTemplate, type TemplateKey,
} from '@/lib/city-push-templates';

const api = '/api/city/settings/push-templates';
const groups = Array.from(new Set(scenarios.map(s => s.group)));
type ResponseData = { templates?: PushTemplate[]; saved?: PushTemplate; sent?: boolean; error?: string };
type Part = 'title' | 'body';

function matches(a: PushTemplate, b: PushTemplate) {
  return a.title === b.title && a.body === b.body && a.enabled === b.enabled;
}

export function PushTemplates({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  const [stored, setStored] = useState<PushTemplate[]>();
  const [key, select] = useState<TemplateKey>('lead');
  const [draft, setDraft] = useState<PushTemplate>();
  const [busy, setBusy] = useState<'save' | 'preview'>();
  const [failure, setFailure] = useState('');
  const [notice, setNotice] = useState('');
  const [loadError, setLoadError] = useState('');
  const [reload, retry] = useState(0);
  const revision = useLiveVersion('settings');
  const title = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  const focused = useRef<Part>('title');
  const item = scenarios.find(s => s.key === key)!;
  const defaults = standardTemplate(key);
  const saved = stored?.find(t => t.key === key) ?? defaults;
  const value = draft ?? saved;
  const issue = templateIssue(value);
  const dirty = !matches(value, saved);
  const stale = dirty && value.version !== saved.version;
  const sample = !issue && samplePush(value);

  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch(api, { cache: 'no-store', signal: controller.signal });
        const data: ResponseData = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok || !data.templates) {
          if (response.status === 403) { setStored(undefined); setDraft(undefined); }
          throw Error(data.error || 'Δεν φορτώθηκαν τα πρότυπα.');
        }
        setStored(data.templates);
        setLoadError('');
      } catch (error) {
        if (!controller.signal.aborted)
          setLoadError(error instanceof Error ? error.message : 'Δεν φορτώθηκαν τα πρότυπα.');
      }
    }
    void read();
    return () => controller.abort();
  }, [revision, reload]);

  useEffect(() => {
    onDirty(dirty);
    if (!dirty) return;
    function leave(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = true; }
    window.addEventListener('beforeunload', leave);
    return () => window.removeEventListener('beforeunload', leave);
  }, [dirty, onDirty]);

  function change(next?: PushTemplate) {
    setDraft(next && !matches(next, saved) ? next : undefined);
    setFailure('');
    setNotice('');
  }
  function insert(field: string) {
    const part = focused.current;
    const node = part === 'title' ? title.current : body.current;
    if (!node) return;
    const start = node.selectionStart ?? value[part].length;
    const end = node.selectionEnd ?? start;
    const token = '{' + field + '}';
    const next = value[part].slice(0, start) + token + value[part].slice(end);
    if (next.length > limits[part]) { setFailure('Δεν υπάρχει χώρος για αυτό το πεδίο.'); return; }
    change({ ...value, [part]: next });
    requestAnimationFrame(() => {
      node.focus();
      node.setSelectionRange(start + token.length, start + token.length);
    });
  }

  async function submit(action: 'save' | 'preview') {
    if (busy || issue || (action === 'save' && (!dirty || stale))) return;
    setBusy(action);
    setFailure('');
    setNotice('');
    try {
      let endpoint;
      if (action === 'preview') {
        const registration = await navigator.serviceWorker?.getRegistration('/');
        endpoint = (await registration?.pushManager?.getSubscription())?.endpoint;
        if (!endpoint) throw Error('Ενεργοποίησε τις ειδοποιήσεις σε αυτή τη συσκευή από την καρτέλα «Ειδοποιήσεις».');
      }
      const response = await fetch(api, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, template: value, endpoint }),
      });
      const data: ResponseData = await response.json();
      if (!response.ok) {
        if (response.status === 409 && action === 'save') retry(n => n + 1);
        throw Error(data.error || 'Η ενέργεια δεν ολοκληρώθηκε.');
      }
      if (data.saved) {
        setStored(current => [...(current ?? []).filter(t => t.key !== key), data.saved!]);
        setDraft(undefined);
        retry(n => n + 1);
        setNotice('Αποθηκεύτηκε για την ομάδα.');
      } else if (data.sent) setNotice('Το δείγμα στάλθηκε μόνο σε αυτή τη συσκευή.');
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Η ενέργεια δεν ολοκληρώθηκε.');
    } finally { setBusy(undefined); }
  }

  return <section className="push-editor" aria-label="Push Notifications">
    <h3>Push Notifications</h3>
    <p>Διαμόρφωσε τα μηνύματα που λαμβάνει η ομάδα. Οι παραλήπτες καθορίζονται από τα δικαιώματά τους.</p>
    {loadError && <p role="alert">{loadError} <button type="button" className="button button-outline"
      onClick={() => retry(n => n + 1)}>Νέα προσπάθεια</button></p>}
    {!stored && !loadError && <p role="status">Φόρτωση προτύπων…</p>}
    {stored && <>
      <div className="push-choice">
        <label>Περίπτωση
          <select value={key} disabled={!!busy} onChange={event => {
            if (dirty && !window.confirm('Να αφήσεις τις αλλαγές χωρίς αποθήκευση;')) return;
            select(event.target.value as TemplateKey);
            focused.current = 'title';
            change();
          }}>
            {groups.map(group => <optgroup key={group} label={group}>
              {scenarios.filter(s => s.group === group).map(s =>
                <option key={s.key} value={s.key}>{s.label}{stored.find(t => t.key === s.key)?.enabled === false ? ' · Ανενεργή' : ''}</option>)}
            </optgroup>)}
          </select>
        </label>
        {key !== 'test' && <button type="button" role="switch" aria-label="Αποστολή στην ομάδα"
          aria-checked={value.enabled} className="push-toggle" disabled={!!busy}
          onClick={() => change({ ...value, enabled: !value.enabled })}>
          <span />{value.enabled ? 'Ενεργή' : 'Ανενεργή'}
        </button>}
      </div>
      {key==='agenda'&&<p>Στις 10:00 ώρα Αθήνας, μόνο αν υπάρχουν συμβάντα για σήμερα. Περιλαμβάνονται και τα ολοήμερα.</p>}
      {key==='event'&&<p>Για κάθε συμβάν με ώρα έναρξης. Η επανάκληση στην ώρα της παραμένει ξεχωριστή ειδοποίηση.</p>}
      {key==='income'&&<p>Μόνο για Owner και Admin, όταν ο συγχρονισμός myDATA εντοπίσει νέο τιμολόγιο εσόδων. Η πρώτη εισαγωγή ιστορικού δεν στέλνει ειδοποιήσεις.</p>}
      <div className="push-columns">
        <div className="push-copy">
          <label>Τίτλος <small aria-hidden="true">{value.title.length}/{limits.title}</small>
            <textarea ref={title} className="push-title" rows={3} disabled={!!busy} maxLength={limits.title} value={value.title}
              onFocus={() => focused.current = 'title'}
              onChange={e => change({ ...value, title: e.target.value.replace(/[\r\n]+/g, ' ') })}/>
          </label>
          <label>Κείμενο <small aria-hidden="true">{value.body.length}/{limits.body}</small>
            <textarea ref={body} rows={4} disabled={!!busy} maxLength={limits.body} value={value.body}
              onFocus={() => focused.current = 'body'}
              onChange={e => change({ ...value, body: e.target.value })}/>
          </label>
          {item.fields.length > 0 && <div>
            <p>Πάτησε για εισαγωγή στο σημείο που γράφεις.</p>
            <div className="push-tokens">{item.fields.map(field =>
              <button type="button" key={field} disabled={!!busy} onMouseDown={e => e.preventDefault()}
                onClick={() => insert(field)}>{'{'+field+'}'}</button>)}</div>
          </div>}
          {issue && <p role="alert">{issue}</p>}
        </div>
        <aside>
          <h4>Προεπισκόπηση</h4>
          {sample ? <div className="push-sample">
            <img src="/city-icon/192?v=3" width={38} height={38} alt=""/>
            <div><small>ILUMA CRM <span>τώρα</span></small>
              <strong>{sample.title}</strong><div>{sample.body}</div>
            </div>
          </div> : <p>Διόρθωσε το μήνυμα για προεπισκόπηση.</p>}
          <p>{!value.enabled ? 'Η αυτόματη αποστολή είναι κλειστή. Μπορείς να δοκιμάσεις το μήνυμα.' :
            key === 'test' ? 'Αποστέλλεται όταν κάποιος ζητήσει δοκιμή στις Ειδοποιήσεις.' :
              'Παράδειγμα με ενδεικτικά στοιχεία. Το μήνυμα μπορεί να φανεί στην κλειδωμένη οθόνη.'}</p>
          <button type="button" className="button button-outline" disabled={!!busy || !!issue}
            onClick={() => void submit('preview')}>{busy === 'preview' ? 'Αποστολή…' : 'Δοκιμή σε αυτή τη συσκευή'}</button>
        </aside>
      </div>
      {stale && <p role="alert">Το πρότυπο άλλαξε σε άλλη συσκευή. Κράτησε ό,τι χρειάζεσαι και φόρτωσε την τελευταία έκδοση.</p>}
      {failure && <p role="alert">{failure}</p>}
      {notice && <p role="status">{notice}</p>}
      <div className="push-actions">
        <button type="button" className="button button-green" disabled={!!busy || !dirty || !!issue || stale}
          onClick={() => void submit('save')}>{busy === 'save' ? 'Αποθήκευση…' : 'Αποθήκευση'}</button>
        {dirty && <button type="button" className="button button-outline" disabled={!!busy}
          onClick={() => change()}>{stale ? 'Φόρτωση τελευταίας έκδοσης' : 'Ακύρωση'}</button>}
        <button type="button" className="push-standard" disabled={!!busy || matches(value, defaults) || stale}
          onClick={() => change({ ...defaults, version: saved.version })}>Επαναφορά προεπιλογής</button>
      </div>
    </>}
  </section>;
}

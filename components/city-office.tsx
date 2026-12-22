'use client';
import {useLiveVersion} from './city-live';
import { useEffect, useState } from 'react';
import { encoding, endpoint, mobile } from '@/lib/city-bulker';
import { statementMoney } from '@/lib/city-client-statement';
import {stages} from '@/lib/city-work-fields';
import { defaultMail, mailFor } from '@/lib/city-offer-options';
const api = '/api/city/office';
export async function office(action: string, values: Record<string, unknown> = {}) {
  const r = await fetch(api, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...values, action }),
  });
  const body = await r.json();
  if (!r.ok) throw Error(body.error || 'Η ενέργεια δεν ολοκληρώθηκε.');
  window.dispatchEvent(new Event('city-refresh'));
  return body;
}
function useView<T>(view: string) {
  const [data, set] = useState<T>();
  const [version, reload] = useState(0);
  const liveRevision=useLiveVersion('settings');
  useEffect(() => {
    const a = new AbortController();
    fetch(api + '?view=' + view, { cache: 'no-store', signal: a.signal })
      .then(async (r) => {
        if (r.ok) set(await r.json());
      })
      .catch(() => {});
    return () => a.abort();
  }, [liveRevision,view, version]);
  return [data, () => reload((v) => v + 1)] as const;
}
export function OfficeSettings() {
  const [s, reload] = useView<{
    sender: string;
    pid: string;
    enabled: boolean;
    configured: boolean;
    template: typeof defaultMail;
  }>('settings');
  const [note, show] = useState('');
  if (!s) return null;
  return (
    <section className="panel city-financial">
      <div className="panel-body">
        <h2>Πρότυπο προσφοράς και Bulker</h2>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const f = e.currentTarget;
            const v = Object.fromEntries(new FormData(f));
            try {
              show((await office('settings', { ...v, enabled: !!v.enabled })).message);
              (f.elements.namedItem('key') as HTMLInputElement).value = '';
              reload();
            } catch (e) {
              show(String(e));
            }
          }}
        >
          <label>
            Θέμα email προσφοράς
            <input name="subject" required maxLength={180} defaultValue={s.template.subject} />
          </label>
          <label>
            Κείμενο · {'{πελάτης} {τίτλος} {link} **έντονα**'}
            <textarea name="body" required maxLength={2500} rows={4} defaultValue={s.template.body} />
          </label>
          <div className="city-financial-form">
            <label>
              auth_key {s.configured ? '· αποθηκευμένο, κενό για διατήρηση' : ''}
              <input name="key" type="password" autoComplete="new-password" />
            </label>
            <label>
              Sender ID
              <input name="sender" defaultValue={s.sender || ''} />
            </label>
            <label>
              PID (προαιρετικό)
              <input name="pid" defaultValue={s.pid || ''} />
            </label>
          </div>
          <p>{endpoint}sms.php · dlr.php · balance.php</p>
          <label>
            <input type="checkbox" name="https" defaultChecked={s.enabled} /> Επιβεβαίωσα τα παραπάνω HTTPS
            endpoints στον λογαριασμό μου
          </label>
          <label>
            <input type="checkbox" name="enabled" defaultChecked={s.enabled} /> Ενεργοποίηση χειροκίνητων SMS
          </label>
          <button className="button button-green">Αποθήκευση</button>
          {s.enabled && (
            <button
              type="button"
              className="button button-outline"
              onClick={() =>
                office('balance')
                  .then((v) => show(v.message))
                  .catch((e) => show(String(e)))
              }
            >
              Υπόλοιπο Bulker
            </button>
          )}
        </form>
        <p role="status">{note}</p>
      </div>
    </section>
  );
}
type Task = {
  target:string; state:string; client:string; name:string; reason:string;
  currency:string; amount_cents:string; vat:string|null; received_on:string;
  vat_number:string|null; billing_address:string|null; city:string|null; phone:string|null; email:string|null;
};
const invoiceStages = ['open','progress','done'];
export function useInvoiceTasks(enabled:boolean, revision:number) {
  const [tasks,set]=useState<Task[]>([]);
  const [error,warn]=useState('');
  const listRevision=useLiveVersion('payments office clients');
  useEffect(()=>{
    if(!enabled)return;
    const a=new AbortController();
    async function read(){
      try {
        const r=await fetch(api+'?view=tasks',{cache:'no-store',signal:a.signal});
        if(r.status===403){set([]);return}
        if(!r.ok)throw Error();
        const body=await r.json();
        if(!a.signal.aborted){set(body);warn('')}
      }catch{if(!a.signal.aborted)warn('Δεν φορτώθηκαν οι εργασίες τιμολόγησης.')}
    }
    void read();
    return ()=>a.abort();
  },[listRevision,enabled,revision]);
  return {tasks:enabled?tasks:[],error:enabled?error:''};
}
export function invoiceLane(t:Task){return stages['to-do'][invoiceStages.indexOf(t.state)]}
export function InvoiceCard({task:t,reload}:{task:Task;reload:()=>void}) {
  const [busy,wait]=useState(false);
  const gross=BigInt(t.amount_cents);
  const money=(n:bigint)=>statementMoney(n,t.currency);
  return <article className="work-card invoice-card">
    <strong>Έκδοση τιμολογίου</strong>
    <a href={'/clients/'+t.client+'?view=projects'}>{t.name}</a>
    <small>{[t.vat_number&&'ΑΦΜ '+t.vat_number,t.billing_address,t.city,t.email,t.phone].filter(Boolean).join(' · ')}</small>
    <p>Αιτιολογία · {t.reason}</p>
    <b>{money(gross)} · {t.received_on.split('-').reverse().join('/')}</b>
    <small>{t.vat!==null?
      'Καθαρά '+money(gross-BigInt(t.vat))+' + ΦΠΑ '+money(BigInt(t.vat)):
      'Χρειάζεται έλεγχος ΦΠΑ ή κατανομής στην καρτέλα.'}</small>
    <a className="button button-green" target="_blank" rel="noopener noreferrer"
       href="https://mydata.aade.gr/timologio/Account/LoginFC">e-Τιμολόγιο ↗</a>
    <select aria-label={'Κατάσταση τιμολόγησης για '+t.name} value={t.state} disabled={busy}
      onChange={async event=>{
        wait(true);
        try{await office('task',{id:t.target,state:event.target.value,previous:t.state})}
        catch(e){alert(e instanceof Error?e.message:'Αποτυχία αλλαγής.')}
        finally{wait(false);reload()}
      }}>
      {stages['to-do'].map((label,i)=><option key={label} value={invoiceStages[i]}>{label}</option>)}
    </select>
  </article>
}
export function Sms({
  id,
  link,
  phone,
  title,
  kind,
}: {
  id: string;
  link: string;
  phone?: string | null;
  title: string;
  kind: 'payment' | 'offer';
}) {
  const [to, setTo] = useState(phone || '');
  const [body, set] = useState('ILUMA · {τίτλος} {link}');
  const [note, show] = useState('');
  const [busy, lock] = useState(false);
  const [event, record] = useState<{ state: string; seq: string; charge: string }>();
  const text = body.replace(/\{(τίτλος|link)\}/g, (_, k) => (k === 'link' ? link : title)).trim();
  const info = encoding(text);
  async function run(action: string) {
    lock(true);
    try {
      const v = await office(action, { id, kind, to, text, link });
      show(v.message || (!v.enabled ? 'Το SMS είναι ανενεργό.' : ''));
      record(action === 'status' ? v.event : (await office('status', { id, kind })).event);
    } catch (e) {
      show(String(e));
    } finally {
      lock(false);
    }
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open) void run('status');
      }}
    >
      <summary>SMS · Bulker</summary>
      {event ? (
        <>
          <p>
            {event.state} · {event.seq} · χρέωση {event.charge ?? '—'}
          </p>
          <button type="button" className="button button-outline" disabled={busy} onClick={() => run('dlr')}>
            Έλεγχος παράδοσης
          </button>
        </>
      ) : (
        <>
          <label>
            Κινητό με κωδικό χώρας
            <input value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <textarea value={body} onChange={(e) => set(e.target.value)} />
          <p style={{ overflowWrap: 'anywhere' }}>{text}</p>
          <p>
            {info.coding === '1' ? 'Unicode' : 'GSM'} · περίπου {info.parts} τμήματα
          </p>
          <button
            type="button"
            className="button button-outline"
            disabled={busy || !mobile(to) || !text.includes(link) || text.length > 800 || !!note}
            onClick={() => {
              if (confirm('Χρεώσιμη αποστολή στο ' + to + ';')) void run('send');
            }}
          >
            Αποστολή SMS
          </button>
        </>
      )}
      <p role="status">{note}</p>
    </details>
  );
}
export function MailEditor({
  initial,
  offer,
  submit,
  busy,
}: {
  initial: typeof defaultMail;
  offer: { client: string; title: string; link: string; email: string; id: string };
  submit: (v: unknown) => void;
  busy: boolean;
}) {
  const [template, set] = useState(initial);
  let preview;
  try {
    preview = mailFor(offer, template);
  } catch {}
  return (
    <details>
      <summary>Προσαρμογή και αποστολή email</summary>
      <p>Πραγματικά στοιχεία · {offer.email} · Μόνο για αυτή την αποστολή</p>
      <label>
        Θέμα
        <input
          maxLength={180}
          value={template.subject}
          onChange={(e) => set({ ...template, subject: e.target.value })}
        />
      </label>
      <label>
        Κείμενο · {'{πελάτης} {τίτλος} {link} **έντονα**'}
        <textarea
          rows={5}
          maxLength={2500}
          value={template.body}
          onChange={(e) => set({ ...template, body: e.target.value })}
        />
      </label>
      {preview && (
        <>
          <b>{preview.subject}</b>
          <iframe
            sandbox=""
            style={{ width: '100%', height: 250 }}
            title="Προεπισκόπηση email"
            srcDoc={preview.html}
          />
          <p style={{ overflowWrap: 'anywhere' }}>{offer.link}</p>
          <button
            className="button button-green"
            disabled={busy}
            onClick={() => {
              if (confirm('Αποστολή στο ' + offer.email + ';'))
                submit({ action: 'send', id: offer.id, email: offer.email, template });
            }}
          >
            Αποστολή email
          </button>
        </>
      )}
    </details>
  );
}

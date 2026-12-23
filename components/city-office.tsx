'use client';
import {DeleteRecord} from './city-delete-record';
import { useLiveVersion } from './city-live';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { validMailbox } from '@/lib/city-financial-fields';
import { mobile, smsMessage, smsSender, type SmsFields } from '@/lib/city-bulker';
import { statementMoney } from '@/lib/city-client-statement';
import { stages } from '@/lib/city-work-fields';
import { defaultMail, mailFor, mailPreviewHtml } from '@/lib/city-offer-options';
const api = '/api/city/office';
export async function office(action: string, values: Record<string, unknown> = {}) {
  const r = await fetch(api, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...values, action }),
  });
  const body = await r.json();
  if (!r.ok) throw Error(body.error || 'Η ενέργεια δεν ολοκληρώθηκε.');
  if (!['balance', 'status', 'dlr', 'send'].includes(action)) window.dispatchEvent(new Event('city-refresh'));
  return body;
}
function useView<T>(view: string) {
  const [data, set] = useState<T>();
  const [failed, fail] = useState(false);
  const [version, reload] = useState(0);
  const liveRevision = useLiveVersion('settings');
  useEffect(() => {
    const a = new AbortController();
    fetch(api + '?view=' + view, { cache: 'no-store', signal: a.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        set(await r.json());
        fail(false);
      })
      .catch(() => {
        if (!a.signal.aborted) fail(true);
      });
    return () => a.abort();
  }, [liveRevision, view, version]);
  return [data, () => reload((v) => v + 1), failed] as const;
}
function explain(error: unknown) {
  return error instanceof Error ? error.message : 'Η ενέργεια δεν ολοκληρώθηκε.';
}
function MessageIcon({ email = false }: { email?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {email ? (
        <>
          <rect x="2" y="4" width="20" height="16" rx="3" />
          <path d="m3 6 9 7 9-7" />
        </>
      ) : (
        <>
          <path d="M5 18a3 3 0 0 1-2-3V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-8l-5 4Z" />
          <path d="M8 9h8M8 13h5" />
        </>
      )}
    </svg>
  );
}

export function OfficeSettings() {
  const [s, reload, failed] = useView<{
    sender: string;
    enabled: boolean;
    configured: boolean;
    managed: boolean;
    template: typeof defaultMail;
  }>('settings');
  const [note, show] = useState('');
  const [balance, setBalance] = useState('');
  const [busy, lock] = useState('');
  if (!s)
    return (
      <p role="status">
        {failed ? 'Δεν φορτώθηκαν οι ρυθμίσεις. Απαιτείται πρόσβαση διαχειριστή.' : 'Φόρτωση ρυθμίσεων…'}
      </p>
    );
  return (
    <form
      className="office-prefs"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const form = e.currentTarget,
          values = Object.fromEntries(new FormData(form));
        show('');
        lock('settings');
        try {
          const answer = await office('settings', { ...values, enabled: !!values.enabled });
          const key = form.elements.namedItem('key') as HTMLInputElement | null;
          if (key) key.value = '';
          show(answer.message);
          setBalance('');
          reload();
        } catch (error) {
          show(explain(error));
        } finally {
          lock('');
        }
      }}
    >
      <section className="msg-box">
        <div className="msg-title">
          <span>
            <MessageIcon />
          </span>
          <div>
            <h3>SMS με Bulker</h3>
            <small>
              Αποστολέας <b>{s.sender}</b> · Προεπιλεγμένο προφίλ
            </small>
          </div>
          <span className="msg-pill" data-ok={s.enabled}>
            {s.enabled ? 'Ενεργό' : s.configured ? 'Ανενεργό' : 'Χωρίς κλειδί'}
          </span>
        </div>
        <div className="msg-switch">
          <label>
            <input type="checkbox" role="switch" name="enabled" defaultChecked={s.enabled} />
            Χειροκίνητη αποστολή SMS
          </label>
          <button
            type="button"
            className="button button-outline"
            disabled={!s.configured || !!busy}
            onClick={async () => {
              lock('balance');
              try {
                setBalance((await office('balance')).message);
              } catch (error) {
                setBalance(explain(error));
              } finally {
                lock('');
              }
            }}
          >
            {busy === 'balance' ? 'Έλεγχος…' : 'Έλεγχος υπολοίπου'}
          </button>
        </div>
        {!s.managed && (
          <label>
            Κλειδί Bulker
            <input
              type="password"
              autoComplete="new-password"
              name="key"
              maxLength={500}
              placeholder={
                s.configured ? 'Άφησέ το κενό για να διατηρηθεί το κλειδί' : 'Επικόλλησε το Auth Key'
              }
            />
          </label>
        )}
        {balance && (
          <div className="msg-note" role="status">
            {balance}
          </div>
        )}
        <small>Οι σύνδεσμοι συντομεύονται αυτόματα. Πριν την αποστολή βλέπεις τον εκτιμώμενο αριθμό SMS.</small>
      </section>
      <section className="msg-box">
        <div className="msg-title">
          <span>
            <MessageIcon email />
          </span>
          <div>
            <h3>Πρότυπο email</h3>
            <small>Για τις νέες προσφορές</small>
          </div>
        </div>
        <label>
          Θέμα
          <input required maxLength={180} name="subject" defaultValue={s.template.subject} />
        </label>
        <label>
          Κείμενο
          <textarea required maxLength={2500} rows={5} name="body" defaultValue={s.template.body} />
        </label>
        <small>Διαθέσιμα πεδία · {'{πελάτης}  {τίτλος}  {link}  **έντονα**'}</small>
      </section>
      <div className="msg-save">
        <span role="status">{note}</span>
        <button className="button button-green" disabled={!!busy}>
          {busy === 'settings' ? 'Αποθήκευση…' : 'Αποθήκευση αλλαγών'}
        </button>
      </div>
    </form>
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
    <DeleteRecord kind="invoice_task" id={t.target} state={t.state} disabled={busy}
      title={['Έκδοση τιμολογίου',t.name,money(gross),t.received_on.split('-').reverse().join('/')].join(' · ')}
      onDeleted={reload}/>
  </article>
}
function Composer({
  subject,
  email = false,
  title,
  busy,
  close,
  children,
  actions,
}: {
  subject: string;
  email?: boolean;
  title: string;
  busy: boolean;
  close: () => void;
  children: ReactNode;
  actions: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      className="msg-dialog"
      data-mail={email}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="msg-title">
        <span>
          <MessageIcon email={email} />
        </span>
        <div>
          <h2 id={titleId}>{title}</h2>
          <small>{subject}</small>
        </div>
        <button type="button" aria-label="Κλείσιμο" disabled={busy} onClick={close}>
          ×
        </button>
      </div>
      <div className="msg-body">{children}</div>
      <div className="msg-footer">{actions}</div>
    </dialog>,
    document.querySelector('.city-ui') ?? document.body,
  );
}

type SmsProps = { id: string; link: string; phone?: string | null; title: string; kind: 'payment' | 'offer' };
type Delivery = { state: string; seq: string; charge: string | null };
type SmsStatus = { enabled: boolean; message: string; event?: Delivery; short?: string; fields?: SmsFields };

export function Sms(props: SmsProps) {
  const [opened, open] = useState(false);
  return (
    <>
      <button className="button button-outline msg-launch" type="button" onClick={() => open(true)}>
        <MessageIcon />
        SMS
      </button>
      {opened && <SmsEditor {...props} key={props.link} close={() => open(false)} />}
    </>
  );
}

function SmsEditor({ id, link, phone, title, kind, close }: SmsProps & { close: () => void }) {
  const defaultNumber=phone && mobile(phone) ? phone : '';
  const [to, setTo] = useState(defaultNumber);
  const [body, setBody] = useState(kind === 'offer' ? 'Δείτε την προσφορά σας' : 'Πληρωμή μέσω ILUMA');
  const [include, addLink] = useState(true);
  const [caps, setCaps] = useState(false);
  const editor=useRef<HTMLTextAreaElement>(null);
  function insertToken(token:string) {
    const field=editor.current;
    if (!field) return;
    const left=body.slice(0,field.selectionStart);
    const right=body.slice(field.selectionEnd);
    const value=(left&&!/\s$/.test(left)?' ':'')+token+(right&&!/^[\s.,;:!?]/.test(right)?' ':'');
    setBody(left+value+right);
    const end=left.length+value.length;
    requestAnimationFrame(()=>{field.focus();field.setSelectionRange(end,end)});
  }
  const [note, show] = useState('');
  const [step, confirm] = useState(false);
  const [busy, lock] = useState(false);
  const [status, record] = useState<SmsStatus>();
  const [revision, reload] = useState(0);
  const [loadError, failed] = useState('');
  const short = status?.short || '';
  const sms = smsMessage(body, short, link, include, status?.fields, caps);
  const number = mobile(to);
  const event = status?.event;
  const rejected = event?.state.startsWith('Σφάλμα · ');
  const sent = !!event && !rejected;
  const delivered = event?.state === 'Παραδόθηκε';
  const terminal = delivered || event?.state === 'Δεν παραδόθηκε';
  const ready = status?.enabled && short && number && !sms.problem && !sent;
  useEffect(() => {
    let active = true;
    failed('');
    office('status', { id, kind, link })
      .then((v) => {
        if (active) record(v);
      })
      .catch((e) => {
        if (active) failed(explain(e));
      });
    return () => {
      active = false;
    };
  }, [id, kind, link, revision]);
  async function run(action: 'send' | 'dlr') {
    if (busy || (action === 'send' && (!step || !ready))) return;
    lock(true);
    show('');
    try {
      const v = await office(action, {
        id,
        kind,
        to,
        text: body,
        includeLink: include, caps,
        preview: sms.text,
        link,
        retrySeq: event?.seq,
      });
      if (action === 'dlr' && v.message === 'Αβέβαιο αποτέλεσμα')
        show('Δεν υπάρχει νεότερη επιβεβαίωση. Έλεγξε ξανά αργότερα.');
    } catch (e) {
      show(explain(e));
    } finally {
      lock(false);
      confirm(false);
      record(undefined);
      reload((n) => n + 1);
    }
  }
  return (
    <Composer
      title={sent ? 'Πορεία SMS' : step ? 'Επιβεβαίωση αποστολής' : 'Αποστολή SMS'}
      subject={title}
      busy={busy}
      close={close}
      actions={
        <>
          <button
            type="button"
            className="button button-outline"
            disabled={busy}
            onClick={() => (step ? confirm(false) : close())}
          >
            {step ? 'Πίσω' : sent ? 'Τέλος' : 'Άκυρο'}
          </button>
          {loadError ? (
            <button type="button" className="button button-green" onClick={() => reload((v) => v + 1)}>
              Νέα προσπάθεια
            </button>
          ) : sent ? (
            !terminal && (
              <button
                type="button"
                className="button button-green"
                disabled={busy}
                onClick={() => run('dlr')}
              >
                {busy ? 'Έλεγχος…' : 'Έλεγχος παράδοσης'}
              </button>
            )
          ) : (
            <button
              type="button"
              className="button button-green"
              disabled={busy || !ready}
              onClick={() => (step ? void run('send') : confirm(true))}
            >
              {busy ? 'Αποστολή…' : step ? 'Αποστολή ' + sms.parts + ' SMS' : 'Συνέχεια'}
            </button>
          )}
        </>
      }
    >
      {loadError ? (
        <div role="alert" className="msg-note">
          {loadError}
        </div>
      ) : !status ? (
        <p role="status">Έλεγχος αποστολής…</p>
      ) : (
        <>
          {event && (
            <div className="msg-delivery" data-ok={delivered} role="status">
              <strong>{event.state}</strong>
              <small>
                Κωδικός {event.seq}
                {event.charge !== null ? ' · Χρέωση ' + event.charge.replace('.', ',') : ''}
              </small>
              {event.state === 'Αβέβαιο αποτέλεσμα' && (
                <small>Έλεγξε την παράδοση πριν από άλλη ενέργεια. Δεν γίνεται αυτόματη επανάληψη.</small>
              )}
            </div>
          )}
          {!sent && (
            <>
              {status.message && (
                <div className="msg-note" role="status">
                  {status.message} <a href="/settings?office=1">Ρυθμίσεις SMS</a>
                </div>
              )}
              {step ? (
                <div className="msg-note">
                  Προς <b>+{number}</b> · Εκτιμώμενη χρέωση <b>{sms.parts} SMS</b>
                </div>
              ) : (
                <>
                  <label>
                    Κινητό παραλήπτη
                    <input
                      type="tel"
                      inputMode="tel"
                      maxLength={60}
                      value={to}
                      placeholder="69XXXXXXXX ή +30…"
                      onChange={(e) => setTo(e.target.value)}
                    />
                  </label>
                  <small>Ισχύει μόνο για αυτό το SMS.</small>
                  {defaultNumber && to!==defaultNumber && <button type="button" className="button button-outline"
                    onClick={()=>setTo(defaultNumber)}>Κινητό καρτέλας</button>}
                  {!number && to && (
                    <small role="alert">
                      Έλεγξε το κινητό. Για αριθμό εξωτερικού βάλε και τον κωδικό χώρας.
                    </small>
                  )}
                  <label>
                    Μήνυμα
                    <textarea
                      ref={editor} rows={3} maxLength={800}
                      value={body} onChange={(e) => setBody(e.target.value)}
                    />
                  </label>
                  <div className="out-tokens" role="group" aria-label="Μεταβλητές SMS">
                    {(['name','company','title','amount','installment','due','phone'] as const).map(key=>{
                      const token='{'+({name:'name',company:'company',title:'τίτλος',amount:'ποσό',installment:'δόση',due:'λήξη',phone:'τηλέφωνο'})[key]+'}';
                      const value=status?.fields?.[key];
                      return value?<button key={key} type="button" title={value}
                        onMouseDown={e=>e.preventDefault()} onClick={()=>insertToken(token)}>{token}</button>:null;
                    })}
                  </div>
                  <div className="msg-switch">
                    <label>
                      <input
                        type="checkbox"
                        role="switch"
                        checked={include}
                        onChange={(e) => addLink(e.target.checked)}
                      />
                      Σύντομος σύνδεσμος {kind === 'offer' ? 'προσφοράς' : 'πληρωμής'}
                    </label>
                  </div>
                </>
              )}
              <div className="msg-preview">
                <div>
                  <b>{smsSender}</b>
                  <span className="msg-pill" aria-live="polite" data-ok={!sms.problem && sms.parts === 1}>
                    {sms.parts} SMS
                  </span>
                </div>
                <div className="msg-bubble">{sms.text}</div>
                <small>
                  {sms.coding === '0' ? 'GSM-7' : 'Unicode'} · {sms.length} / {sms.limit}
                </small>
                {sms.parts > 1 && <small>Το μήνυμα θα σταλεί ολόκληρο σε {sms.parts} SMS.</small>}
                {!step && sms.suggestion && !sms.problem && (
                  <button
                    type="button"
                    className="msg-suggest"
                    onClick={() => {
                      setCaps(true);
                    }}
                  >
                    Μετατροπή σε κεφαλαία για {sms.suggestion.parts} SMS
                  </button>
                )}
              </div>
              {!step && caps && (
                <button
                  type="button"
                  className="msg-suggest"
                  onClick={() => {
                    setCaps(false);
                  }}
                >
                  Επαναφορά αρχικού κειμένου
                </button>
              )}
              {(sms.problem || !short) && (
                <small role="alert">{sms.problem || 'Ο σύνδεσμος δεν είναι ενεργός.'}</small>
              )}
            </>
          )}
        </>
      )}
      {note && (
        <div className="msg-note" role="status">
          {note}
        </div>
      )}
    </Composer>
  );
}

export function MailEditor({
  initial,
  offer,
  submit,
  busy,
  available,
}: {
  initial: typeof defaultMail;
  offer: { client: string; title: string; link: string; email: string; id: string };
  submit: (v: unknown) => Promise<boolean | undefined>;
  busy: boolean;
  available: boolean;
}) {
  const [opened, open] = useState(false);
  const [template, set] = useState(initial);
  const [to,setTo]=useState('');
  const [original,setOriginal]=useState('');
  const recipient=to.trim();
  const valid=validMailbox(recipient);
  const [review, check] = useState(false);
  const [failed, warn] = useState(false);
  let preview;
  if (opened)
    try {
      preview = mailFor(offer, template);
    } catch {}
  return (
    <>
      <button
        type="button"
        className="button button-green msg-launch"
        disabled={busy}
        onClick={() => {
          setTo(offer.email);
          setOriginal(offer.email);
          open(true);
          check(false);
          warn(false);
        }}
      >
        <MessageIcon email />
        Email
      </button>
      {opened && (
        <Composer
          email
          title={review ? 'Έλεγχος email' : 'Email προσφοράς'}
          subject={recipient || offer.client}
          busy={busy}
          close={() => open(false)}
          actions={
            <>
              <button
                type="button"
                className="button button-outline"
                disabled={busy}
                onClick={() => (review ? check(false) : open(false))}
              >
                {review ? 'Επεξεργασία' : 'Άκυρο'}
              </button>
              <button
                type="button"
                className="button button-green"
                disabled={busy || !valid || !preview || (review && !available)}
                onClick={async () => {
                  if (!review) {
                    check(true);
                    return;
                  }
                  const sent = await submit({ action: 'send', id: offer.id, email: recipient, overrideRecipient: recipient!==original, template });
                  if (sent) open(false);
                  else warn(true);
                }}
              >
                {busy ? 'Αποστολή…' : review ? 'Αποστολή email' : 'Προεπισκόπηση'}
              </button>
            </>
          }
        >
          {!available && (
            <div role="status" className="msg-note">
              Οι αποστολές email είναι ανενεργές. Μπορείς να ελέγξεις την προεπισκόπηση.
            </div>
          )}
          {failed && (
            <div role="alert" className="msg-note">
              Δεν επιβεβαιώθηκε η αποστολή. Έλεγξε την κατάσταση της προσφοράς.
            </div>
          )}
          {!review ? (
            <>
              <label>
                Email παραλήπτη
                <input type="email" required maxLength={254} value={to} onChange={e=>setTo(e.target.value)} />
              </label>
              {!valid&&<small role="alert">Συμπλήρωσε μία έγκυρη διεύθυνση email.</small>}
              {original && to!==original && <button type="button" className="button button-outline"
                onClick={()=>setTo(original)}>Επαναφορά παραλήπτη</button>}
              <label>
                Θέμα
                <input
                  maxLength={180}
                  value={template.subject}
                  onChange={(e) => set({ ...template, subject: e.target.value })}
                />
              </label>
              <label>
                Κείμενο
                <textarea
                  rows={7}
                  maxLength={2500}
                  value={template.body}
                  onChange={(e) => set({ ...template, body: e.target.value })}
                />
              </label>
              <small>{'{πελάτης} · {τίτλος} · {link} · **έντονα**'}</small>
              <small>Οι αλλαγές ισχύουν μόνο για αυτή την αποστολή.</small>
            </>
          ) : (
            preview && (
              <>
                <p>Προς <b>{recipient}</b></p>
                <b>{preview.subject}</b>
                <iframe sandbox="" title="Προεπισκόπηση email" srcDoc={mailPreviewHtml(preview.html)} />
              </>
            )
          )}
          {!preview && <small role="alert">Έλεγξε το θέμα και το κείμενο.</small>}
        </Composer>
      )}
    </>
  );
}

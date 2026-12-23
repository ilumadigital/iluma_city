'use client';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {useDepositMatches} from './city-deposit-match';
import {receiptCents} from '@/lib/city-receipt-amounts';
import { EntryDialog } from './city-entry-dialog';
import { useLiveVersion } from './city-live';
import type { Customer } from './city-financial';
import type { FinancialAgreement } from '@/lib/city-financial-types';
import { depositCutoff } from '@/lib/city-deposit-date';
import { centsInput } from '@/lib/city-financial-fields';
import {
  calculatePlan,
  initialPrice,
  initialSchedule,
  priceTotals,
  decimal,
} from '@/lib/city-agreement-pricing';
import { Pricing, Payments, Amounts, money } from './city-agreement-pricing';

type Choice = Customer & { vat_number?: string; trade_name?: string; city?: string };
function ClientSearch({ choose }: { choose: (c: Customer) => void }) {
  const list = useId();
  const [query, search] = useState(''),
    [open, show] = useState(false),
    [position, highlight] = useState(0);
  const [rows, set] = useState<Choice[]>([]),
    [message, note] = useState('');
  const live = useLiveVersion('clients');
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    set([]);
    highlight(0);
    note('Αναζήτηση…');
    const id = setTimeout(async () => {
      try {
        const response = await fetch('/api/city/clients?q=' + encodeURIComponent(query.trim()), {
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!response.ok) throw Error();
        const data = await response.json();
        if (!controller.signal.aborted) {
          set(data.clients);
          note(data.clients.length ? '' : 'Δεν βρέθηκε πελάτης. Δοκίμασε επωνυμία, ΑΦΜ ή email.');
        }
      } catch {
        if (!controller.signal.aborted) note('Η αναζήτηση δεν ολοκληρώθηκε. Δοκίμασε ξανά.');
      }
    }, 160);
    return () => {
      clearTimeout(id);
      controller.abort();
    };
  }, [open, query, live]);
  useEffect(() => {
    if (open) document.getElementById(list + position)?.scrollIntoView({ block: 'nearest' });
  }, [open, position, list]);
  return (
    <div
      className="deal-search"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) show(false);
      }}
    >
      <label>
        Πελάτης *
        <input
          role="combobox"
          aria-controls={list}
          aria-expanded={open}
          aria-autocomplete="list"
          aria-activedescendant={open && rows[position] ? list + position : undefined}
          value={query}
          autoComplete="off"
          onFocus={() => show(true)}
          onClick={() => show(true)}
          onChange={(e) => {
            set([]);
            search(e.target.value);
            show(true);
          }}
          placeholder="Επωνυμία, διακριτικός τίτλος, email ή ΑΦΜ"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && open) {
              e.preventDefault();
              e.stopPropagation();
              show(false);
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              if (open && rows[position]) choose(rows[position]);
              else show(true);
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              show(true);
              highlight((p) => Math.max(0, Math.min(rows.length - 1, p + (e.key === 'ArrowDown' ? 1 : -1))));
            }
          }}
        />
      </label>
      {open && (
        <div className="deal-search-results">
          {message && <p role="status">{message}</p>}
          <div role="listbox" id={list} aria-label="Αποτελέσματα πελατών">
            {rows.map((entry, i) => (
              <button
                type="button"
                role="option"
                key={entry.id}
                tabIndex={-1}
                id={list + i}
                aria-selected={i === position}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(entry)}
              >
                <b>{entry.name}</b>
                <small>
                  {[entry.trade_name, entry.vat_number && 'ΑΦΜ ' + entry.vat_number, entry.email, entry.city]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
type Props = {
  issue: string;
  client: Customer | null;
  draft: FinancialAgreement | null;
  save: (action: Record<string, unknown>) => Promise<boolean>;
  onClose: () => void;
  busy: boolean;
};
export function AgreementForm({ client, draft, save, onClose, busy, issue }: Props) {
  const [step, go] = useState(1);
  const [warn, flag] = useState(false);
  const [firstEmail,setFirstEmail] = useState<string|null>(null);
  const [noEmail, skip] = useState(!draft?.settlement);
  const [historical, setHistorical] = useState(Boolean(draft?.draft_plan[0]?.receivedOn));
  const [singlePaid, setSinglePaid] = useState(draft?.draft_plan[0]?.receivedOn ?? '');
  const [recordDeposit, setRecordDeposit] = useState(false);
  const [depositDate, setDepositDate] = useState('');
  const [depositAmount, setDepositAmount] = useState('');
  const [resolution, decide] = useState('');
  const [singleDue, setSingleDue] = useState(
    draft?.draft_plan.length === 1 ? draft.draft_plan[0].dueOn || '' : '',
  );
  const fallback = !!draft?.settlement && resolution === 'fallback';
  const original = draft?.original_plan ?? draft?.draft_plan ?? [];
  const [selected, setSelected] = useState<Customer | null>(
    draft
      ? {
          id: draft.client_id,
          name: draft.client_name,
          email: draft.recipient_email ?? draft.client_email ?? client?.email ?? null,
        }
      : client,
  );
  const [email, setEmail] = useState(selected?.email ?? '');
  const [title, setTitle] = useState(draft?.title ?? '');
  const [price, setPrice] = useState(() => initialPrice(draft));
  const [schedule, setSchedule] = useState(() => initialSchedule(draft));
  const [emailPreview, setEmailPreview] = useState<{
    recipient: string | null;
    subject: string;
    text: string;
    html: string;
  } | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [previewBusy, setPreviewBusy] = useState(false);
  const agreementForm = useRef<HTMLFormElement>(null);
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Athens' }).format(new Date());
  let totals: ReturnType<typeof priceTotals> | null = null;
  let preview: ReturnType<typeof calculatePlan> | null = null;
  let pricingError = '',
    planError = '';
  try {
    totals = priceTotals(price);
  } catch (e) {
    if (price.amount || warn) pricingError = e instanceof Error ? e.message : 'Συμπλήρωσε το ποσό.';
  }
  if (totals)
    try {
      preview = fallback ? original : calculatePlan(BigInt(totals.totalCents), schedule, singleDue);
    } catch (e) {
      if (
        warn ||
        !schedule.rows.some((r, i) => !r.value && !(schedule.balance && i === schedule.rows.length - 1))
      )
        planError = e instanceof Error ? e.message : 'Έλεγξε τις δόσεις.';
    }
  const defaultEmail = draft ? (draft.client_email ?? client?.email) : selected?.email;
  const agreementEmail = email.trim() || defaultEmail || '';
  const recipient = firstEmail?.trim() ?? agreementEmail;
  const suppress = historical || recordDeposit || noEmail || !recipient;
  const paymentDate = (i: number) => schedule.kind === 'single' ? singlePaid : schedule.rows[i]?.receivedOn ?? '';
  const depositMatches=useDepositMatches(step===3 && price.currency==='EUR' && (recordDeposit||historical) ? selected?.id??'':'',
    historical?(preview??[]).map((r,i)=>({label:r.label,cents:String(r.amountCents),date:paymentDate(i)})):
    [{label:'Κατάθεση',cents:String(receiptCents(depositAmount)??''),date:depositDate}]);
  function nextStep() {
    const form = agreementForm.current!;
    flag(true);
    if (
      !selected ||
      !form.reportValidity() ||
      !title.trim() ||
      (step === 2 && !preview) ||
      (draft?.settlement && !resolution)
    )
      return;
    flag(false);
    setEmailPreview(null);
    setPreviewError('');
    go(step + 1);
  }
  function formPayload(form: HTMLFormElement) {
    if (!totals || !preview) throw Error('Έλεγξε το ποσό και τις δόσεις.');
    return {
      ...Object.fromEntries(new FormData(form).entries()),
      clientId: selected?.id,
      id: draft?.id,
      version: draft?.version,
      amount: decimal(price.amount),
      vat: centsInput(totals.vatCents),
      vatIncluded: price.included,
      ...(price.manualVat === null ? { vatRate: price.rate } : {}),
      currency: price.currency,
      historical,
      installments: preview.map((item, i) => ({
        ...item, activateOn: null,
        ...(historical ? { dueOn: null, receivedOn: paymentDate(i) } : {}),
      })),
      recipientEmail: agreementEmail===defaultEmail ? '' : agreementEmail,
      noEmail: suppress,
      resolution,
    };
  }
  async function previewOutput(format: 'pdf' | 'email') {
    const form = agreementForm.current;
    if (!selected || !form?.reportValidity() || !preview || previewBusy) return;
    const payload = {...formPayload(form),recipientEmail:recipient};
    const tab = format === 'pdf' ? window.open('', '_blank') : null;
    if (tab) tab.opener = null;
    setPreviewError('');
    setPreviewBusy(true);
    try {
      const response = await fetch('/api/city/financial?preview=' + format, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error((await response.json()).error);
      if (format === 'email') setEmailPreview(await response.json());
      else {
        const url = URL.createObjectURL(await response.blob());
        if (tab) tab.location.href = url;
        else {
          const link = document.createElement('a');
          link.href = url;
          link.download = 'proforma-preview.pdf';
          link.click();
        }
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
    } catch (issue) {
      tab?.close();
      setPreviewError(issue instanceof Error ? issue.message : 'Η προεπισκόπηση απέτυχε.');
    } finally {
      setPreviewBusy(false);
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step < 3) {
      nextStep();
      return;
    }
    if (!selected || !preview || busy || previewBusy) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if(depositMatches.busy && submitter instanceof HTMLButtonElement && submitter.value==='finalize')return;
    if (
      draft?.settlement &&
      (!resolution || !(submitter instanceof HTMLButtonElement) || submitter.value !== 'finalize')
    )
      return;
    if (
      await save({
        ...formPayload(event.currentTarget),
        ...(!suppress && submitter instanceof HTMLButtonElement && submitter.value==='finalize'
          ? {deliveryEmail:recipient} : {}),
        ...(depositMatches.marks.some(Boolean) && submitter instanceof HTMLButtonElement && submitter.value==='finalize'
          ?{invoiceMarks:depositMatches.marks}:{}),
        ...(recordDeposit ? {priorDeposit:{receivedOn:depositDate,amount:depositAmount}} : {}),
        action: 'save',
        intent:
          submitter instanceof HTMLButtonElement && submitter.value === 'finalize' ? 'finalize' : 'draft',
      })
    )
      onClose();
  }
  return (
    <EntryDialog
      title={draft?.settlement ? 'Απόφαση διακανονισμού' : historical ? 'Παλιά συμφωνία'
        : draft ? 'Επεξεργασία πρόχειρου' : 'Νέα συμφωνία'}
      steps={[draft?.settlement ? 'Απόφαση' : 'Στοιχεία', 'Ποσό και δόσεις', 'Έλεγχος']}
      step={step - 1}
      busy={busy || previewBusy}
      close={onClose}
    >
      <form
        className={'deal-form' + (warn ? ' checked-agreement' : '')}
        ref={agreementForm}
        onInvalid={(event) => {
          flag(true);
          const details = (event.target as Element).closest('details');
          if (details) details.open = true;
        }}
        onSubmit={submit}
      >
        {draft?.settlement && (
          <section className="agreement-decision">
            <strong>Αίτημα πελάτη</strong>
            <p className="agreement-request">{draft.settlement}</p>
            {step === 1 ? (
              <>
                <fieldset className="agreement-options">
                  <legend>Απόφαση *</legend>
                  <label>
                    <input
                      type="radio"
                      name="resolution"
                      value="approve"
                      checked={resolution === 'approve'}
                      required
                      onChange={() => decide('approve')}
                    />
                    Έγκριση με το πλάνο που θα ορίσω
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="resolution"
                      value="fallback"
                      checked={resolution === 'fallback'}
                      required
                      onChange={() => decide('fallback')}
                    />
                    Απόρριψη και χρήση του αρχικού πλάνου
                  </label>
                </fieldset>
                <small>
                  Η απόφαση καταχωρίζεται στο τελευταίο βήμα. Με την απόρριψη του αιτήματος η συμφωνία
                  παραμένει σε ισχύ.
                </small>
              </>
            ) : (
              <b>
                {fallback ? 'Απόρριψη αιτήματος · Αρχικό πλάνο πελάτη' : 'Έγκριση αιτήματος · Έλεγχος δόσεων'}
              </b>
            )}
          </section>
        )}
        <div className="deal-first" hidden={step !== 1}>
          <section className="deal-box">
            <h3>Πελάτης και έργο</h3>
            {selected ? (
              <div className="deal-chosen">
                <div>
                  <small>Πελάτης</small>
                  <strong>{selected.name}</strong>
                </div>
                {!draft && !client && (
                  <button
                    type="button"
                    className="deal-link"
                    onClick={() => {
                      setSelected(null);
                      setEmail('');
                      skip(true);
                    }}
                  >
                    Αλλαγή πελάτη
                  </button>
                )}
              </div>
            ) : (
              <ClientSearch
                choose={(c) => {
                  setSelected(c);
                  setEmail(c.email ?? '');
                  flag(false);
                }}
              />
            )}
            {warn && !selected && <p role="alert">Επίλεξε πελάτη από τα αποτελέσματα.</p>}
            <label>
              Τίτλος συμφωνίας *
              <input
                name="title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                maxLength={160}
                placeholder="π.χ. Κατασκευή ηλεκτρονικού καταστήματος"
              />
            </label>
            {warn && title && !title.trim() && <p role="alert">Συμπλήρωσε τον τίτλο της συμφωνίας.</p>}
            <div className="deal-grid">
              <label>
                Ημερομηνία συμφωνίας *
                <input
                  name="agreedOn"
                  readOnly={!!draft?.settlement}
                  type="date"
                  defaultValue={draft?.agreed_on ?? today}
                  required
                />
              </label>
              <label>
                Email συμφωνίας
                <input
                  name="recipientEmail"
                  type="email"
                  placeholder={defaultEmail || 'Προαιρετικό'}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  maxLength={254}
                />
              </label>
            </div>
          </section>
          <details className="deal-box deal-extra">
            <summary>
              Πρόσθετα στοιχεία <small>Προαιρετικά</small>
            </summary>
            <div className="deal-grid">
              <label>
                Κατηγορία
                <input name="category" defaultValue={draft?.category} maxLength={100} />
              </label>
              <label hidden={!!draft?.source_offer}>
                Αναφορά προσφοράς
                <input name="offerReference" defaultValue={draft?.offer_reference} maxLength={160} />
              </label>
              <label>
                Έναρξη
                <input
                  name="startsOn"
                  type="date"
                  readOnly={!!draft?.settlement}
                  defaultValue={draft?.starts_on ?? (draft?.settlement ? draft.agreed_on : '')}
                />
              </label>
              <label>
                Εκτιμώμενη ολοκλήρωση
                <input name="endsOn" type="date" defaultValue={draft?.ends_on ?? ''} />
              </label>
              <label className="deal-wide">
                Ιδιωτικός σύνδεσμος συμφωνητικού (HTTPS)
                <input
                  name="contract"
                  type="url"
                  pattern="https://.+"
                  maxLength={1000}
                  defaultValue={draft?.contract_url ?? ''}
                />
              </label>
              <label>
                Περιγραφή
                <textarea name="description" defaultValue={draft?.description} maxLength={3000} rows={2} />
              </label>
              <label>
                Εσωτερικές σημειώσεις
                <textarea name="notes" defaultValue={draft?.notes} maxLength={3000} rows={2} />
              </label>
            </div>
          </details>
        </div>
        {step > 1 && (
          <div className="deal-context">
            <strong>{title}</strong>
            <span>{selected?.name}</span>
          </div>
        )}
        {step === 2 && (
          <>
            {!draft?.settlement && (
              <section className="deal-box">
                <div className="deal-title">
                  <h3>Τύπος συμφωνίας</h3>
                  <div className="deal-switch" role="group" aria-label="Τύπος συμφωνίας">
                    <button type="button" aria-pressed={!historical} onClick={() => setHistorical(false)}>Νέα</button>
                    <button type="button" aria-pressed={historical} onClick={() => {
                      setHistorical(true);
                      setRecordDeposit(false);
                      setEmailPreview(null);
                    }}>Παλιά</button>
                  </div>
                </div>
                <p className="deal-subtle">{historical
                  ? 'Όλες οι δόσεις έχουν πληρωθεί. Βάλε την ημερομηνία κάθε κατάθεσης. Δεν θα σταλεί email στον πελάτη.'
                  : 'Για πληρωμές που αναμένεις. Στο επόμενο βήμα επιλέγεις αν θα σταλεί email.'}</p>
              </section>
            )}
            {draft?.settlement ? (
              <section className="deal-box">
                <Amounts price={price} totals={totals} />
                <p>
                  {fallback
                    ? 'Θα χρησιμοποιηθούν οι αρχικές δόσεις του πελάτη.'
                    : 'Προσάρμοσε τις δόσεις στο αίτημα του πελάτη. Το σύνολο παραμένει ίδιο.'}
                </p>
                {fallback &&
                  original.map((row, i) => (
                    <p key={i}>
                      {row.label} · {money(row.amountCents, draft.currency)}
                    </p>
                  ))}
              </section>
            ) : (
              <Pricing price={price} setPrice={setPrice} totals={totals} error={pricingError} />
            )}
            {!fallback && (
              <Payments
                schedule={schedule}
                setSchedule={setSchedule}
                price={price}
                totals={totals}
                preview={preview}
                error={planError}
                due={singleDue}
                setDue={setSingleDue}
                historical={historical}
                today={today}
                paid={singlePaid}
                setPaid={setSinglePaid}
              />
            )}
          </>
        )}
        {step === 3 && preview && (
          <>
            <Amounts price={price} totals={totals} />
            <section className="deal-box">
              <h3>{historical ? 'Παλιά συμφωνία · Καταθέσεις' : 'Πλάνο πληρωμής'}</h3>
              {preview.map((r, i) => (
                <div className="deal-review" key={i}>
                  <div>
                    <b>{r.label}</b>
                    <small>
                      {historical ? 'Πληρώθηκε στις ' + paymentDate(i).split('-').reverse().join('/') : <>
                        {i ? 'Χειροκίνητη ενεργοποίηση' : 'Άμεση ενεργοποίηση'}
                        {r.dueOn ? ' · Λήξη ' + r.dueOn.split('-').reverse().join('/') : ''}
                      </>}
                    </small>
                  </div>
                  <strong>{money(r.amountCents, price.currency)}</strong>
                </div>
              ))}
            </section>
            {historical && depositMatches.view}
            {historical ? (
              <p role="status">Με την οριστικοποίηση θα καταχωριστούν όλες οι δόσεις ως εξοφλημένες με τραπεζική κατάθεση.
                Οι αποδείξεις θα αποθηκευτούν χωρίς αποστολή email ή δημιουργία To Do για τιμολόγιο.</p>
            ) : <section className="deal-box">
              <h3>Πρώτο αίτημα πληρωμής · {money(preview[0].amountCents, price.currency)}</h3>
              {!draft?.settlement && (
                <label className="deal-check">
                  <input type="checkbox" checked={recordDeposit} onChange={e=>{
                    setRecordDeposit(e.target.checked);
                    setEmailPreview(null);
                  }} />
                  Παλιά κατάθεση (3+ ημερών)
                </label>
              )}
              {recordDeposit ? <>
                <div className="deal-grid">
                  <label>Ημερομηνία κατάθεσης
                    <input type="date" value={depositDate} max={depositCutoff()} required
                      onChange={e=>setDepositDate(e.target.value)} />
                  </label>
                  <label>Ποσό κατάθεσης ({price.currency})
                    <input inputMode="decimal" value={depositAmount} required maxLength={20}
                      placeholder={centsInput(preview[0].amountCents)} onChange={e=>setDepositAmount(e.target.value)} />
                  </label>
                </div>
                <p role="status">Η κατάθεση θα καταλογιστεί στην πρώτη δόση. Τυχόν επιπλέον ποσό θα μείνει ως πιστωτικό.
                  Το προτιμολόγιο και η απόδειξη θα αποθηκευτούν χωρίς αποστολή email.</p>
                {depositMatches.view}
              </> : <>
                <label>Email μόνο για το πρώτο αίτημα
                  <input type="email" maxLength={254} value={firstEmail??agreementEmail}
                    onChange={event=>{setFirstEmail(event.target.value);if(!event.target.value.trim())skip(true);setEmailPreview(null)}}/>
                </label>
                <p>
                  {suppress
                    ? 'Δεν θα σταλεί email με την οριστικοποίηση. Μπορείς να το στείλεις αργότερα από τις ενέργειες της δόσης.'
                    : 'Με την οριστικοποίηση το προτιμολόγιο θα μπει σε αναμονή αποστολής στο ' +
                      recipient +
                      '.'}
                </p>
                {recipient && (
                  <label className="deal-check">
                    <input type="checkbox" checked={!noEmail} onChange={(e) => skip(!e.target.checked)} /> Αποστολή email πρώτης πληρωμής με την οριστικοποίηση
                  </label>
                )}
                {!recipient && <small>Για αποστολή email συμπλήρωσε τον παραλήπτη.</small>}
              </>}
              <div className="city-client-actions">
                <button
                  className="button button-outline"
                  type="button"
                  disabled={busy || previewBusy}
                  onClick={() => void previewOutput('pdf')}
                >
                  Προεπισκόπηση PDF
                </button>
                <button
                  className="button button-outline"
                  type="button"
                  disabled={busy || previewBusy || recordDeposit}
                  onClick={() => void previewOutput('email')}
                >
                  Προεπισκόπηση email
                </button>
              </div>
              {previewError && <p role="alert">{previewError}</p>}
              {emailPreview && (
                <section aria-label="Προεπισκόπηση email">
                  <h4>{emailPreview.subject}</h4>
                  <p>Παραλήπτης {emailPreview.recipient ?? 'Δεν έχει οριστεί'}</p>
                  <iframe title="Μορφοποιημένη προεπισκόπηση email" sandbox="" srcDoc={emailPreview.html} />
                  <details>
                    <summary>Κείμενο email</summary>
                    <p style={{ whiteSpace: 'pre-wrap' }}>{emailPreview.text}</p>
                  </details>
                  <p>Ο σύνδεσμος πληρωμής δημιουργείται κατά την οριστικοποίηση.</p>
                </section>
              )}
            </section>}
          </>
        )}
        {issue && <p role="alert">{issue}</p>}
        <div className="entry-actions">
          {step > 1 && (
            <button
              className="button button-outline"
              type="button"
              disabled={busy || previewBusy}
              onClick={() => {
                flag(false);
                setFirstEmail(null);
                go(step - 1);
              }}
            >
              Πίσω
            </button>
          )}
          {step < 3 ? (
            <button className="button button-green" type="button" onClick={nextStep}>
              Συνέχεια
            </button>
          ) : (
            <>
              <button
                className="button button-outline"
                type="submit"
                value="draft"
                hidden={!!draft?.finalized_at || !!draft?.settlement || recordDeposit}
                disabled={recordDeposit || busy || previewBusy || !selected || !preview}
              >
                Αποθήκευση πρόχειρου
              </button>
              <button
                className="button button-green"
                type="submit"
                value="finalize"
                disabled={
                  (!!draft?.settlement && !resolution) || busy || previewBusy || depositMatches.busy || !selected || !preview
                }
              >
                {historical ? 'Οριστικοποίηση χωρίς email' : recordDeposit ? 'Οριστικοποίηση και καταχώριση κατάθεσης' : draft?.settlement
                  ? fallback
                    ? 'Απόρριψη και ενεργοποίηση αρχικού πλάνου'
                    : 'Έγκριση και ενεργοποίηση πλάνου'
                  : 'Οριστικοποίηση και δημιουργία αιτήματος'}
              </button>
            </>
          )}
        </div>
      </form>
    </EntryDialog>
  );
}

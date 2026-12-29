'use client';
import { cityTimestamp } from '@/lib/city-dates';
import { CityDateInput } from './city-date-input';
import {DeleteRecord} from './city-delete-record';
import {useLiveVersion} from './city-live';
import { useEffect, useState } from 'react';
import { CustomerPicker, type Customer } from './city-financial';
import { EntryDialog } from './city-entry-dialog';
import type { Proposal } from '@/lib/city-proposals';
import { statementMoney } from '@/lib/city-client-statement';
import { centsInput, validMailbox } from '@/lib/city-financial-fields';
import { Sms, MailEditor } from './city-office';
import { offerPreview } from '@/lib/city-offer-page';
import { pricing, mailFor, mailPreviewHtml, defaultMail, type Term } from '@/lib/city-offer-options';
import { receiptCents } from '@/lib/city-receipt-amounts';

const path = '/api/city/proposals';
const statuses: Record<string, string> = {
  accepted: 'Αποδεκτή',
  rejected: 'Απορρίφθηκε',
  withdrawn: 'Αποσύρθηκε',
  open: 'Ενεργή',
};
const blank = () => ({
  mail: defaultMail,
  key: crypto.randomUUID(),
  client_id: '',
  client: '',
  recipient: '',
  title: '',
  description: '',
  rate: '',
  target: '',
  intro: '',
  sections: [] as Term[],
  expires_on: '',
  previous: '',
  items: [{ label: '', amount: '' }],
});
export function CityProposals({client}:{client?:Customer}) {
  const [step, go] = useState(0);
  const [previewMode, mode] = useState<'email' | 'page'>('email');
  const stages = ['Στοιχεία', 'Ποσά και όροι', 'Έλεγχος'];
  const [draft, set] = useState<ReturnType<typeof blank> | null>(null);
  const [items, show] = useState<Proposal[]>([]);
  const [notice, message] = useState('');
  const [admin, manage] = useState(false);
  const [live, enable] = useState(false);
  const [busy, lock] = useState(false);
  const [template, base] = useState(defaultMail);
  let price: ReturnType<typeof pricing> | undefined;
  try {
    if (draft) price = pricing(draft.items, draft.rate);
  } catch {}
  const difference =
    price && draft?.target && receiptCents(draft.target) !== null
      ? receiptCents(draft.target)! - price.total
      : BigInt(0);
  const sample =
    draft && price
      ? {
          ...draft,
          items: draft.items.map((i) => ({ label: i.label, cents: String(receiptCents(i.amount)) })),
          content: { intro: draft.intro, sections: draft.sections, rate: draft.rate },
          vat_cents: String(price.vat),
          amount_cents: String(price.total),
        }
      : null;
  const email =
    sample && step === 2 && draft?.mail.body.trim() && draft.mail.subject.trim()
      ? mailFor({ ...sample, link: 'https://example.invalid/preview' }, draft.mail)
      : null;
  const [revision, load] = useState(0);
  const liveRevision=useLiveVersion('proposals agreements clients office settings');
  useEffect(() => {
    const a = new AbortController();
    void fetch(client?path+'?client='+encodeURIComponent(client.id):path, { signal: a.signal, cache: 'no-store' })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw Error(body.error);
        if (!a.signal.aborted) {
          show(body.offers);
          base(body.template);
          enable(body.canSend);
          manage(body.admin);
        }
      })
      .catch((e) => {
        if (!a.signal.aborted) message(e.message);
      });
    return () => a.abort();
  }, [liveRevision,revision,client?.id]);
  async function submit(input: unknown) {
    if (busy) return;
    lock(true);
    message('');
    try {
      const r = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (!r.ok) throw Error((await r.json()).error);
      const body = await r.json();
      set(null);
      load((n) => n + 1);
      message(
        body.delivery === 'review'
          ? 'Έλεγξε την αποστολή στον πάροχο.'
          : body.delivery === 'submitted'
            ? 'Ο πάροχος δέχτηκε το email.'
            : 'Η προσφορά ενημερώθηκε.',
      );
      return true;
    } catch (e) {
      message(e instanceof Error ? e.message : 'Αποτυχία αποθήκευσης.');
      return false;
    } finally {
      lock(false);
    }
  }
  return (
    <section className="panel offer-workspace">
      <header>
        <h2>Προσφορές</h2>
      </header>
      <div className="panel-body city-financial">
        <div className="city-client-actions">
          <button
            className="button button-green"
            disabled={!!draft || busy}
            onClick={() => {
              go(0);
              mode('email');
              message('');
              set({ ...blank(), mail: template, client_id:client?.id??'', client:client?.name??'', recipient:client?.email??'' });
            }}
          >
            + Νέα προσφορά
          </button>
          <button
            className="button button-outline"
            onClick={() => {
              message('');
              load((n) => n + 1);
            }}
          >
            Ανανέωση
          </button>
        </div>
        {!draft && notice && <p role="status">{notice}</p>}
        {draft && (
          <EntryDialog
            title={draft.previous ? 'Νέα έκδοση προσφοράς' : 'Νέα προσφορά'}
            steps={stages}
            step={step}
            busy={busy}
            close={() => {
              message('');
              set(null);
            }}
          >
            <form
              className="offer-steps"
              onSubmit={(e) => {
                e.preventDefault();
                if (!draft.client_id) {
                  message('Επίλεξε πελάτη από τα αποτελέσματα.');
                  return;
                }
                if (step === 0 && !validMailbox(draft.recipient.trim())) {
                  message('Συμπλήρωσε μία έγκυρη διεύθυνση email.');
                  return;
                }
                if (step === 0 && (!draft.mail.subject.trim() || !draft.mail.body.trim())) {
                  message('Συμπλήρωσε θέμα και μήνυμα.');
                  return;
                }
                if (
                  step === 1 &&
                  (!price || difference !== BigInt(0) || (draft.target && receiptCents(draft.target) === null))
                ) {
                  message('Έλεγξε τα ποσά και τον συντελεστή ΦΠΑ.');
                  return;
                }
                if (step < 2) {
                  message('');
                  go(step + 1);
                  return;
                }
                if (!draft.previous || confirm('Η προηγούμενη έκδοση θα αποσυρθεί. Συνέχεια;')) void submit(draft);
              }}
            >
              <div key={step}>
                {step === 0 && (
                  <>
                    {draft.previous || client ? (
                      <p>{draft.client}</p>
                    ) : (
                      <CustomerPicker
                        chosen={
                          draft.client_id
                            ? { id: draft.client_id, name: draft.client, email: draft.recipient }
                            : null
                        }
                        onChoose={(c) =>
                          set({
                            ...draft,
                            client_id: c?.id ?? '',
                            client: c?.name ?? '',
                            recipient: c?.email ?? '',
                          })
                        }
                      />
                    )}
                    <fieldset>
                      <legend>Στοιχεία προσφοράς</legend>
                      <div className="city-financial-form">
                        <label>
                          Τίτλος *
                          <input
                            required
                            maxLength={160}
                            value={draft.title}
                            onChange={(e) => set({ ...draft, title: e.target.value })}
                          />
                        </label>
                        <label>
                          Ισχύει έως *
                          <CityDateInput
                            required
                            value={draft.expires_on}
                            onValueChange={iso => set({ ...draft, expires_on: iso })}
                          />
                        </label>
                        <label>
                          Email προσφοράς και συμφωνίας *
                          <input type="email" required maxLength={254} value={draft.recipient}
                            onChange={e=>set({...draft,recipient:e.target.value})} placeholder="name@example.gr" />
                        </label>
                      </div>
                      <small>Για διαφορετικό παραλήπτη μόνο στο email προσφοράς, άλλαξέ τον κατά την αποστολή.</small>
                    </fieldset>
                    <fieldset>
                      <legend>Μόνο στο email</legend>
                      <div className="city-financial-form entry-stack">
                        <label>
                          Θέμα email *
                          <input
                            required
                            maxLength={180}
                            value={draft.mail.subject}
                            onChange={(e) => set({ ...draft, mail: { ...draft.mail, subject: e.target.value } })}
                          />
                        </label>
                        <label>
                          Μήνυμα email *
                          <textarea
                            rows={4}
                            required
                            maxLength={2500}
                            value={draft.mail.body}
                            onChange={(e) => set({ ...draft, mail: { ...draft.mail, body: e.target.value } })}
                          />
                        </label>
                      </div>
                      <small>Για αυτόματη συμπλήρωση χρησιμοποίησε {'{πελάτης}, {τίτλος}, {link}'}.</small>
                    </fieldset>
                    <fieldset>
                      <legend>Στο email και στη σελίδα προσφοράς</legend>
                      <div className="city-financial-form">
                        <label>
                          Εισαγωγή
                          <textarea
                            rows={4}
                            maxLength={1200}
                            value={draft.intro}
                            onChange={(e) => set({ ...draft, intro: e.target.value })}
                          />
                        </label>
                        <label>
                          Περιγραφή
                          <textarea
                            rows={4}
                            value={draft.description}
                            maxLength={900}
                            onChange={(e) => set({ ...draft, description: e.target.value })}
                          />
                        </label>
                      </div>
                    </fieldset>
                  </>
                )}
                {step === 1 && (
                  <>
                    <fieldset>
                      <legend>Υπηρεσίες και ΦΠΑ</legend>
                      {draft.items.map((row, i) => (
                        <div className="city-financial-form entry-service" key={i}>
                          <label>
                            Υπηρεσία {i + 1}
                            <input
                              required
                              maxLength={100}
                              value={row.label}
                              onChange={(e) =>
                                set({
                                  ...draft,
                                  items: draft.items.map((r, j) =>
                                    i === j ? { ...r, label: e.target.value } : r,
                                  ),
                                })
                              }
                            />
                          </label>
                          <label>
                            Αξία προ ΦΠΑ (€)
                            <input
                              required
                              inputMode="decimal"
                              value={row.amount}
                              onChange={(e) =>
                                set({
                                  ...draft,
                                  items: draft.items.map((r, j) =>
                                    i === j ? { ...r, amount: e.target.value } : r,
                                  ),
                                })
                              }
                            />
                          </label>
                          <button
                            type="button"
                            className="button button-outline"
                            disabled={draft.items.length === 1}
                            onClick={() => set({ ...draft, items: draft.items.filter((_, j) => j !== i) })}
                          >
                            Αφαίρεση
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        className="button button-outline"
                        disabled={draft.items.length >= 12}
                        onClick={() => set({ ...draft, items: [...draft.items, { label: '', amount: '' }] })}
                      >
                        + Υπηρεσία
                      </button>
                      <div className="city-financial-form">
                        <label>
                          ΦΠΑ (%) · π.χ. 24
                          <input
                            required
                            inputMode="decimal"
                            value={draft.rate}
                            onChange={(e) => set({ ...draft, rate: e.target.value })}
                          />
                        </label>
                        <label>
                          Επιθυμητό τελικό ποσό (€) · προαιρετικό
                          <input
                            inputMode="decimal"
                            value={draft.target}
                            placeholder={price ? centsInput(String(price.total)) : ''}
                            onChange={(e) => set({ ...draft, target: e.target.value })}
                          />
                        </label>
                      </div>
                      {price ? (
                        <p>
                          Καθαρή αξία {statementMoney(price.net)} · ΦΠΑ {statementMoney(price.vat)} ·{' '}
                          <b>Σύνολο {statementMoney(price.total)}</b>
                        </p>
                      ) : (
                        <p>Συμπλήρωσε καθαρές αξίες και συντελεστή ΦΠΑ με έως δύο δεκαδικά.</p>
                      )}
                      {difference !== BigInt(0) && (
                        <p role="alert">
                          Διαφορά στόχου {statementMoney(difference)} · διόρθωσε τις καθαρές αξίες. Ο συντελεστής
                          παραμένει σταθερός.
                        </p>
                      )}
                    </fieldset>
                    <fieldset>
                      <legend>Όροι ανά κατηγορία</legend>{' '}
                      <p>Χρησιμοποίησε **έντονη γραφή** και αλλαγές γραμμής.</p>
                      {draft.sections.map((t, i) => {
                        const update = (patch: Partial<Term>) =>
                          set({
                            ...draft,
                            sections: draft.sections.map((v, j) => (i === j ? { ...v, ...patch } : v)),
                          });
                        return (
                          <fieldset key={i}>
                            <div className="city-financial-form entry-stack">
                              <label>
                                Κατηγορία {i + 1}
                                <input
                                  required
                                  maxLength={100}
                                  placeholder="π.χ. Υποχρεώσεις πελάτη"
                                  value={t.title}
                                  onChange={(e) => update({ title: e.target.value })}
                                />
                              </label>
                              <label>
                                Κείμενο όρων
                                <textarea
                                  required
                                  maxLength={3000}
                                  rows={4}
                                  value={t.body}
                                  onChange={(e) => update({ body: e.target.value })}
                                />
                              </label>
                              <label className="city-financial-check">
                                <input
                                  type="checkbox"
                                  checked={t.required}
                                  onChange={(e) => update({ required: e.target.checked })}
                                />{' '}
                                Υποχρεωτική αποδοχή
                              </label>
                              <button
                                className="button button-outline"
                                type="button"
                                onClick={() =>
                                  set({ ...draft, sections: draft.sections.filter((_, j) => i !== j) })
                                }
                              >
                                Αφαίρεση κατηγορίας
                              </button>
                            </div>
                          </fieldset>
                        );
                      })}
                      <button
                        type="button"
                        className="button button-outline"
                        disabled={draft.sections.length >= 12}
                        onClick={() =>
                          set({ ...draft, sections: [...draft.sections, { title: '', body: '', required: true }] })
                        }
                      >
                        + Κατηγορία όρων
                      </button>
                    </fieldset>
                  </>
                )}
                {step === 2 && sample && email && (
                  <>
                    <h3>
                      {draft.client} · {draft.title}
                    </h3>
                    <p>
                      {draft.recipient} · {statementMoney(BigInt(sample.amount_cents))} με ΦΠΑ
                    </p>
                    <div className="city-client-actions">
                      {(['email', 'page'] as const).map((v) => (
                        <button
                          type="button"
                          key={v}
                          className={'button ' + (previewMode === v ? 'button-green' : 'button-outline')}
                          onClick={() => mode(v)}
                        >
                          {v === 'email' ? 'Email' : 'Σελίδα πελάτη'}
                        </button>
                      ))}
                    </div>
                    {previewMode === 'email' && (
                      <p>
                        <b>{email.subject}</b>
                      </p>
                    )}
                    <p>Πραγματικά στοιχεία προσφοράς · ενδεικτικός σύνδεσμος. Η δημιουργία δεν στέλνει email.</p>
                    <iframe
                      title="Προεπισκόπηση προσφοράς"
                      sandbox=""
                      srcDoc={previewMode === 'email' ? mailPreviewHtml(email.html) : offerPreview(sample)}
                    />
                  </>
                )}
              </div>
              {notice && <p role="alert">{notice}</p>}
              <div className="entry-actions">
                {step > 0 && (
                  <button
                    type="button"
                    className="button button-outline"
                    disabled={busy}
                    onClick={() => {
                      go(step - 1);
                      message('');
                    }}
                  >
                    Πίσω
                  </button>
                )}
                <button type="submit" className="button button-green" disabled={busy}>
                  {step === 2 ? 'Δημιουργία προσφοράς' : 'Συνέχεια'}
                </button>
              </div>
            </form>
          </EntryDialog>
        )}
        <p className="offer-hint">Κοινοποίησε τον σύνδεσμο μόνο στον παραλήπτη. Η αποδοχή δημιουργεί συμφωνία και έργο και ξεκινά την πρώτη πληρωμή, εκτός αν εκκρεμεί διακανονισμός.</p>
        {items.map((o) => (
          <details
            key={o.id}
            id={'offer-' + o.id}
            ref={(node) => {
              if (node && location.hash === '#' + node.id && !node.open) {
                node.open = true;
                node.scrollIntoView();
              }
            }}
          >
            <summary className="offer-row">
              <span><strong>{o.title}</strong><small>{o.client} · Έκδοση {o.revision}</small></span>
              <b>{statementMoney(BigInt(o.amount_cents))}</b>
              <span className="badge">{o.state === 'open' && !o.active ? 'Έληξε' : statuses[o.state]}</span>
            </summary>
            <div className="offer-content">
            <div className="offer-facts">
              <div><small>Ισχύει έως</small><strong>{o.expires_on.split('-').reverse().join('/')}</strong></div>
              <div><small>Καθαρή αξία</small><strong>{statementMoney(BigInt(o.amount_cents)-BigInt(o.vat_cents))}</strong></div>
              <div><small>ΦΠΑ</small><strong>{statementMoney(BigInt(o.vat_cents))}</strong></div>
            </div>
            {o.description&&<p>{o.description}</p>}
            {o.items.map((i,n)=><div className="offer-item" key={n}><span>{i.label}</span><b>{statementMoney(BigInt(i.cents))}</b></div>)}
            <p>{o.content?.intro}</p>
            {o.content?.sections.map((t, i) => (
              <p key={i}>
                <b>
                  {t.title} {o.acceptance?.checked.includes(i) ? '✓' : ''}
                </b>{' '}
                · {t.body}
              </p>
            ))}
            {o.alert_state && o.alert_state!=='deleted' && (
              <p>
                Email διαχείρισης ·{' '}
                {o.alert_state === 'submitted'
                  ? 'Υποβλήθηκε στον πάροχο'
                  : o.alert_state === 'waiting'
                    ? 'Αναμονή worker και ρυθμίσεων'
                    : 'Έλεγξε το αποτέλεσμα στον πάροχο'}
              </p>
            )}
            {o.acceptance && (
              <p style={{ color: '#16945b' }}>
                ✓ Αποδοχή · {o.acceptance.plan.map((r) => statementMoney(BigInt(r.amountCents))).join(' + ')}{' '}
                {o.acceptance.request && ' · Υποβλήθηκε αίτημα διακανονισμού'}
              </p>
            )}

            {o.responded_by && (
              <p>
                Απάντηση από {o.responded_by} ·{' '}
                {o.resolved_at && cityTimestamp(o.resolved_at, true)}
              </p>
            )}
            </div>
            <div className="offer-actions">
              {o.link && admin && !o.delivery_started && (
                <MailEditor
                  initial={o.content?.mail ?? template}
                  offer={{ ...o, link: o.link, email: o.content?.recipient ?? o.email ?? '' }}
                  submit={submit}
                  busy={busy || !!draft}
                  available={live}
                />
              )}
              {admin && o.link && <Sms kind="offer" id={o.id} title={o.title} link={o.link} phone={o.phone} />}
              {o.link && (
                <>
                  <a className="button button-outline" href={o.link} target="_blank" rel="noreferrer">
                    Προβολή
                  </a>
                  <button
                    className="button button-outline"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(o.link!);
                        message('Ο σύνδεσμος αντιγράφηκε.');
                      } catch {
                        message('Άνοιξε την προβολή και αντέγραψε τη διεύθυνση.');
                      }
                    }}
                  >
                    Αντιγραφή συνδέσμου
                  </button>
                </>
              )}
              {o.active && !o.link && <p>Η πύλη δεν έχει ρυθμιστεί.</p>}
            </div>
              {o.delivery_started && (
                <p>
                  {o.delivery_result === 'submitted'
                    ? 'Το email υποβλήθηκε στον πάροχο.'
                    : 'Εκκρεμεί επιβεβαίωση αποστολής. Έλεγξε τον πάροχο.'}
                </p>
              )}
            <div className="offer-actions secondary">
              {o.agreement_removed ? <span>Η συνδεδεμένη συμφωνία διαγράφηκε.</span> : (
                <a className="button button-outline" href={'/clients/' + o.client_id + '?view=projects'+
                  (o.agreement_id?(o.agreement_archived?'&agreements=archive':'')+'#agreement-'+o.agreement_id:'')}>
                  {o.agreement_id?'Προβολή συμφωνίας':'Συμφωνίες πελάτη'}
                </a>
              )}
              {o.state === 'open' && (
                <>
                  <button
                    className="button button-outline"
                    disabled={busy || !!draft}
                    onClick={() => {
                      go(0);
                      mode('email');
                      message('');
                      set({
                        ...blank(),
                        previous: o.id,
                        mail: o.content?.mail ?? template,
                        title: o.title,
                        client_id: o.client_id,
                        client: o.client,
                        recipient: o.content?.recipient ?? o.email ?? '',
                        expires_on: o.expires_on,
                        description: o.description,
                        rate: o.content?.rate ?? '',
                        intro: o.content?.intro ?? '',
                        sections: o.content?.sections ?? [],
                        target: o.content ? '' : centsInput(o.amount_cents),
                        items: o.items.map((i) => ({ label: i.label, amount: centsInput(i.cents) })),
                      });
                    }}
                  >
                    Νέα έκδοση
                  </button>
                  <button
                    className="button button-outline"
                    disabled={busy}
                    onClick={() => {
                      if (confirm('Απενεργοποίηση του συνδέσμου της προσφοράς;'))
                        void submit({ action: 'withdraw', id: o.id });
                    }}
                  >
                    Απόσυρση
                  </button>
                </>
              )}
              <DeleteRecord kind="proposal" id={o.id} version={o.revision} state={o.state}
                title={o.client+' · '+o.title+' · Έκδοση '+o.revision} disabled={busy||!!draft}
                onDeleted={()=>{message('Η προσφορά διαγράφηκε.');load(value=>value+1)}}/>
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}

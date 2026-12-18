'use client';
import { useEffect, useState } from 'react';
import { WorkLookup } from './city-work';
import type { Proposal } from '@/lib/city-proposals';
import { statementMoney } from '@/lib/city-client-statement';
import { centsInput } from '@/lib/city-financial-fields';
import { Sms, MailEditor } from './city-office';
import { pricing, choices, rich, defaultMail, type Term } from '@/lib/city-offer-options';
import { receiptCents } from '@/lib/city-receipt-amounts';

const path = '/api/city/proposals';
const statuses: Record<string, string> = {
  accepted: 'Αποδεκτή',
  rejected: 'Απορρίφθηκε',
  withdrawn: 'Αποσύρθηκε',
  open: 'Ενεργή',
};
const blank = () => ({
  key: crypto.randomUUID(),
  client_id: '',
  client: '',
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
export function CityProposals() {
  const [draft, set] = useState<ReturnType<typeof blank> | null>(null);
  const [items, show] = useState<Proposal[]>([]);
  const [notice, message] = useState('');
  const [admin, manage] = useState(false);
  const [live, enable] = useState(false);
  const [busy, lock] = useState(false);
  const [template, base] = useState(defaultMail);
  let price;
  try {
    if (draft) price = pricing(draft.items, draft.rate);
  } catch {}
  const difference =
    price && draft?.target && receiptCents(draft.target) !== null
      ? receiptCents(draft.target)! - price.total
      : BigInt(0);
  const [revision, load] = useState(0);
  useEffect(() => {
    const a = new AbortController();
    void fetch(path, { signal: a.signal, cache: 'no-store' })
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
  }, [revision]);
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
    } catch (e) {
      message(e instanceof Error ? e.message : 'Αποτυχία αποθήκευσης.');
    } finally {
      lock(false);
    }
  }
  return (
    <section className="panel">
      <header>
        <h2>Προσφορές</h2>
      </header>
      <div className="panel-body city-financial">
        <div className="city-client-actions">
          <button className="button button-green" disabled={!!draft || busy} onClick={() => set(blank())}>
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
        {notice && <p role="status">{notice}</p>}
        {draft && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.previous || confirm('Η προηγούμενη έκδοση θα αποσυρθεί. Συνέχεια;'))
                void submit(draft);
            }}
          >
            <fieldset disabled={busy}>
              <legend>{draft.previous ? 'Αναθεώρηση' : 'Στοιχεία προσφοράς'}</legend>
              <div className="city-financial-form">
                {draft.previous ? (
                  <strong>{draft.client}</strong>
                ) : (
                  <WorkLookup
                    type="client"
                    value={draft.client}
                    onPick={(h) => set({ ...draft, client_id: h?.id || '', client: h?.name || '' })}
                  />
                )}
                <label>
                  Τίτλος
                  <input
                    required
                    maxLength={160}
                    value={draft.title}
                    onChange={(e) => set({ ...draft, title: e.target.value })}
                  />
                </label>
                <label>
                  Ισχύει έως
                  <input
                    required
                    type="date"
                    value={draft.expires_on}
                    onChange={(e) => set({ ...draft, expires_on: e.target.value })}
                  />
                </label>
              </div>
              {draft.items.map((row, i) => (
                <div className="city-financial-form" key={i}>
                  <label>
                    Υπηρεσία {i + 1}
                    <input
                      required
                      maxLength={100}
                      value={row.label}
                      onChange={(e) =>
                        set({
                          ...draft,
                          items: draft.items.map((r, j) => (i === j ? { ...r, label: e.target.value } : r)),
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
                          items: draft.items.map((r, j) => (i === j ? { ...r, amount: e.target.value } : r)),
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
                <label>
                  Εισαγωγή
                  <textarea
                    maxLength={1200}
                    value={draft.intro}
                    onChange={(e) => set({ ...draft, intro: e.target.value })}
                  />
                </label>
                <label>
                  Περιγραφή
                  <textarea
                    value={draft.description}
                    maxLength={900}
                    onChange={(e) => set({ ...draft, description: e.target.value })}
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
              <h3>Όροι ανά κατηγορία</h3>
              <p>Χρησιμοποίησε **έντονη γραφή** και αλλαγές γραμμής.</p>
              {draft.sections.map((t, i) => {
                const update = (patch: Partial<Term>) =>
                  set({
                    ...draft,
                    sections: draft.sections.map((v, j) => (i === j ? { ...v, ...patch } : v)),
                  });
                return (
                  <fieldset key={i}>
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
                    <textarea
                      required
                      maxLength={3000}
                      rows={4}
                      value={t.body}
                      onChange={(e) => update({ body: e.target.value })}
                    />
                    <label>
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
                      onClick={() => set({ ...draft, sections: draft.sections.filter((_, j) => i !== j) })}
                    >
                      Αφαίρεση κατηγορίας
                    </button>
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
              {price && (
                <details>
                  <summary>Προεπισκόπηση πελάτη · χωρίς ενεργό σύνδεσμο</summary>
                  <h2>{draft.title}</h2>
                  <p>
                    {draft.client} · έως {draft.expires_on}
                  </p>
                  <p dangerouslySetInnerHTML={{ __html: rich(draft.intro) }} />
                  {draft.items.map((r, i) => (
                    <p key={i}>
                      {r.label} · {r.amount} €
                    </p>
                  ))}
                  <b>
                    ΦΠΑ {draft.rate}% · {statementMoney(price.vat)} · Σύνολο {statementMoney(price.total)}
                  </b>
                  <p dangerouslySetInnerHTML={{ __html: rich(draft.description) }} />
                  {draft.sections.map((t, i) => (
                    <div key={i}>
                      <h3>{t.title}</h3>
                      <p dangerouslySetInnerHTML={{ __html: rich(t.body) }} />
                      <label>
                        <input type="checkbox" disabled /> Αποδέχομαι · {t.title}{' '}
                        {t.required ? '(υποχρεωτικό)' : '(προαιρετικό)'}
                      </label>
                    </div>
                  ))}
                  {choices(price.total).map((plan) => (
                    <p key={plan.length}>
                      {plan.length === 1 ? 'Εφάπαξ' : plan.length + ' δόσεις'} ·{' '}
                      {plan.map((i) => statementMoney(BigInt(i.amountCents))).join(' + ')}
                    </p>
                  ))}
                  {price.total > 300000 && (
                    <p>Δυνατότητα αιτήματος ειδικού διακανονισμού με έγκριση της ILUMA</p>
                  )}
                </details>
              )}
              <button
                disabled={!price || difference !== BigInt(0) || !draft.client_id}
                className="button button-green"
              >
                Δημιουργία προσφοράς
              </button>{' '}
              <button type="button" className="button button-outline" onClick={() => set(null)}>
                Ακύρωση
              </button>
            </fieldset>
          </form>
        )}
        <p>
          Η αποδοχή δημιουργεί προσχέδιο συμφωνίας και κάρτα έργου. Κάθε σύνδεσμος επιτρέπει στον κάτοχό του
          να απαντήσει. Κοινοποίησέ τον μόνο στον παραλήπτη.
        </p>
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
            <summary>
              {o.client} · {o.title} · {statementMoney(BigInt(o.amount_cents))} · Έκδοση {o.revision} ·{' '}
              {o.state === 'open' && !o.active ? 'Έληξε' : statuses[o.state]}
            </summary>
            <p>
              Ισχύει έως {o.expires_on.split('-').reverse().join('/')}. {o.description}
            </p>
            {o.items.map((i, n) => (
              <p key={n}>
                {i.label} · {statementMoney(BigInt(i.cents))}
              </p>
            ))}
            <p>{o.content?.intro}</p>
            {o.content?.sections.map((t, i) => (
              <p key={i}>
                <b>
                  {t.title} {o.acceptance?.checked.includes(i) ? '✓' : ''}
                </b>{' '}
                · {t.body}
              </p>
            ))}
            {o.alert_state && (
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
            {admin && o.link && <Sms kind="offer" id={o.id} title={o.title} link={o.link} phone={o.phone} />}
            <p>ΦΠΑ · {statementMoney(BigInt(o.vat_cents))}</p>
            {o.responded_by && (
              <p>
                Απάντηση από {o.responded_by} ·{' '}
                {o.resolved_at &&
                  new Date(o.resolved_at).toLocaleString('el-GR', { timeZone: 'Europe/Athens' })}
              </p>
            )}
            <div className="city-client-actions">
              <a className="button button-outline" href={'/clients/' + o.client_id + '?view=projects'}>
                Συμφωνίες πελάτη
              </a>
              {o.delivery_started && (
                <p>
                  {o.delivery_result === 'submitted'
                    ? 'Το email υποβλήθηκε στον πάροχο.'
                    : 'Εκκρεμεί επιβεβαίωση αποστολής. Έλεγξε τον πάροχο.'}
                </p>
              )}
              {o.link && admin && o.email && !o.delivery_started && (
                <MailEditor
                  initial={template}
                  offer={{ ...o, link: o.link, email: o.email }}
                  submit={submit}
                  busy={busy || !!draft || !live}
                />
              )}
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
                  <a
                    className="button button-green"
                    href={
                      'mailto:' +
                      encodeURIComponent(o.email || '') +
                      '?subject=' +
                      encodeURIComponent('ILUMA · ' + o.title.replace(/[\r\n]/g, ' ')) +
                      '&body=' +
                      encodeURIComponent(
                        'Καλησπέρα σας,\n\nΜπορείτε να δείτε την προσφορά μας και να απαντήσετε έως ' +
                          o.expires_on.split('-').reverse().join('/') +
                          ' στον προσωπικό σύνδεσμο\n' +
                          o.link +
                          '\n\nΕυχαριστούμε,\nILUMA',
                      )
                    }
                  >
                    Σύνταξη email
                  </a>
                </>
              )}
              {o.active && !o.link && <p>Η πύλη δεν έχει ρυθμιστεί.</p>}
              {o.state === 'open' && (
                <>
                  <button
                    className="button button-outline"
                    disabled={busy || !!draft}
                    onClick={() =>
                      set({
                        ...blank(),
                        previous: o.id,
                        title: o.title,
                        client_id: o.client_id,
                        client: o.client,
                        expires_on: o.expires_on,
                        description: o.description,
                        rate: o.content?.rate ?? '',
                        intro: o.content?.intro ?? '',
                        sections: o.content?.sections ?? [],
                        target: o.content ? '' : centsInput(o.amount_cents),
                        items: o.items.map((i) => ({ label: i.label, amount: centsInput(i.cents) })),
                      })
                    }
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
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}

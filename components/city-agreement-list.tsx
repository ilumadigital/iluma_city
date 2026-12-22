'use client';
import Link from 'next/link';
import {
  agreementViews,
  type AgreementView,
  type AgreementCounts,
  type FinancialAgreement,
} from '@/lib/city-financial-types';
import { CitySymbol } from './city-symbol';

const filters: Record<AgreementView, string> = {
  current: 'Όλες εκτός αρχείου',
  pending: 'Χρειάζονται ενέργεια',
  settlement: 'Αιτήματα διακανονισμού',
  draft: 'Πρόχειρα',
  final: 'Οριστικοποιημένες',
  archive: 'Αρχείο συμφωνιών',
};

export function AgreementFilters({
  counts,
  view,
  query,
  choose,
  search,
  client,
  children,
}: {
  children: React.ReactNode;
  counts: AgreementCounts;
  view: AgreementView;
  query: string;
  client: boolean;
  choose: (v: AgreementView) => void;
  search: (q: string) => void;
}) {
  const { pending, settlement } = counts;
  const offers = pending - settlement;
  const onlyPending = view === 'pending' && !query;
  return (
    <>
      {(pending > 0 || view === 'pending') && (
        <section className="agreement-alert" data-clear={!pending} aria-label="Εκκρεμότητες συμφωνιών">
          <strong>{pending || '✓'}</strong>
          <div>
            <h3>{pending === 1 ? 'Χρειάζεται ενέργεια' : pending ? 'Χρειάζονται ενέργεια' : 'Δεν υπάρχουν εκκρεμότητες'}</h3>
            {pending > 0 && (
              <p>
                {[
                  settlement > 0 && (settlement === 1 ? '1 διακανονισμός' : settlement + ' διακανονισμοί'),
                  offers > 0 && offers + ' για οριστικοποίηση',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
          </div>
          <button
            className="button button-outline"
            type="button"
            onClick={() => choose(onlyPending || !pending ? 'current' : 'pending')}
          >
            {onlyPending || !pending ? 'Όλες οι συμφωνίες' : 'Μόνο εκκρεμότητες'}
          </button>
        </section>
      )}
      <div className="city-client-actions agreement-filters">
        {children}
        <input
          type="search"
          aria-label="Αναζήτηση συμφωνιών"
          placeholder={client ? 'Τίτλος, κατηγορία ή προσφορά' : 'Πελάτης, τίτλος ή προσφορά'}
          value={query}
          maxLength={200}
          onChange={(e) => search(e.target.value)}
        />
        <select
          aria-label="Προβολή συμφωνιών"
          value={view}
          onChange={(e) => choose(e.target.value as AgreementView)}
        >
          {agreementViews.map((v) => (
            <option key={v} value={v}>
              {filters[v]} ({counts[v]})
            </option>
          ))}
        </select>
        {(query || (view !== 'current' && view !== 'pending')) && (
          <button type="button" className="button button-outline" onClick={() => choose('current')}>
            Καθαρισμός
          </button>
        )}
      </div>
      {view === 'pending' && pending > 0 && (
        <details className="agreement-help">
          <summary>Πότε μειώνεται ο αριθμός στο μενού;</summary>
          <p>
            Μόλις οριστικοποιήσεις συμφωνία από προσφορά ή αποφασίσεις για αίτημα διακανονισμού. Οι δόσεις και
            τα χειροκίνητα πρόχειρα εξαιρούνται.
          </p>
        </details>
      )}
    </>
  );
}

export function AgreementHeading({
  agreement: a,
  amount,
  date,
  client,
  busy,
  edit,
}: {
  agreement: FinancialAgreement;
  amount: string;
  date: string;
  client: boolean;
  busy: boolean;
  edit: () => void;
}) {
  const pending = !!a.attention;
  const draft = !a.finalized_at && !a.settlement;
  const state = a.archived
    ? 'Στο αρχείο'
    : a.settlement
      ? 'Εκκρεμεί απόφαση διακανονισμού'
      : pending
        ? 'Εκκρεμεί οριστικοποίηση'
        : draft
          ? 'Πρόχειρο'
          : 'Οριστικοποιημένη';
  return (
    <>
      <div className="agreement-heading">
        <div>
          <h3>{a.title}</h3>
          <p>
            {!client && (
              <>
                <Link href={'/clients/' + a.client_id}>{a.client_name}</Link> ·{' '}
              </>
            )}
            {date}
          </p>
        </div>
        <div className="agreement-price">
          <strong>{amount}</strong>
          <span
            className="agreement-state"
            data-state={a.archived ? 'archive' : pending ? 'pending' : draft ? 'draft' : 'final'}
          >
            {state}
          </span>
        </div>
      </div>
      {!a.archived && (draft || a.settlement) && (
        <div className="agreement-reason">
          <div>
            {a.settlement ? (
              <>
                <strong>Αίτημα πελάτη</strong>
                <p className="agreement-request">{a.settlement}</p>
                <p>Επίλεξε νέο πλάνο ή διατήρησε την αρχική επιλογή του πελάτη.</p>
              </>
            ) : (
              <p>
                {pending
                  ? 'Ο πελάτης αποδέχτηκε την προσφορά. Έλεγξε τα στοιχεία και τις δόσεις για να οριστικοποιήσεις τη συμφωνία.'
                  : 'Χειροκίνητο πρόχειρο. Δεν μετρά στις εκκρεμότητες.'}
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={busy}
            className={'button ' + (pending ? 'button-green' : 'button-outline')}
            onClick={edit}
          >
            {a.settlement ? 'Απόφαση διακανονισμού' : pending ? 'Έλεγχος συμφωνίας' : 'Επεξεργασία πρόχειρου'}
          </button>
        </div>
      )}
      {a.archived && a.settlement && (
        <p className="agreement-request">Αίτημα διακανονισμού · {a.settlement}</p>
      )}
      <div className="agreement-links">
        {!client && (
          <Link
            href={
              '/clients/' +
              a.client_id +
              '?view=projects' +
              (a.archived ? '&agreements=archive' : '') +
              '#agreement-' +
              a.id
            }
          >
            Διαχείριση στην καρτέλα
          </Link>
        )}
        {a.source_offer && (
          <Link href={'/proposals#offer-' + a.source_offer}>
            <CitySymbol name="receipt-text" />
            Προσφορά
          </Link>
        )}
        {a.contract_url && (
          <a href={a.contract_url} target="_blank" rel="noreferrer">
            Συμφωνητικό ↗
          </a>
        )}
        {a.project && <Link href={'/board?find=' + encodeURIComponent(a.project)}>Έργο · {a.project}</Link>}
      </div>
    </>
  );
}

'use client';
import { CityDateInput } from './city-date-input';
import { useEffect, useState } from 'react';
import { athensDay } from '@/lib/city-live-fields';
import { eventUntil } from '@/lib/city-agenda-fields';
import { meetingTime, type LeadMeeting } from '@/lib/city-lead-next';
import type { Draft } from '@/lib/city-message-fields';
import { meetingValues, neededFields, templateFields, type Values } from '@/lib/city-message-templates';

type Offer = { revision: number; expires_on: string; title: string; active: boolean; link: string | null };
type Option = { label: string; values: Values };

export function TemplateFields({ draft, change }: { draft: Draft; change: (values: Values) => void }) {
  const { template, source, id, values = {} } = draft;
  const [options, setOptions] = useState<Option[]>([]);
  const [hint, report] = useState('');
  const fields = neededFields(draft);
  const offer = fields.includes('offer_link');
  const meeting = template === 'meet' || template === 'visit' || template === 'reminder';
  useEffect(() => {
    if (!id || !source || (!offer && !meeting)) return;
    const controller = new AbortController();
    const url = offer
      ? '/api/city/proposals?client=' + id
      : '/api/city/leads/appointments?source=' + source + '&ids=' + id;
    report(offer ? 'Αναζήτηση ενεργών προσφορών…' : 'Έλεγχος ημερολογίου…');
    setOptions([]);
    fetch(url, { signal: controller.signal, cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data = await r.json();
        if (controller.signal.aborted) return;
        const now = Date.now();
        const entries: Option[] = offer
          ? (data.offers as Offer[])
              .filter((p) => p.active && p.link)
              .map((p) => ({
                label:
                  p.title +
                  ' · Έκδοση ' +
                  p.revision +
                  ' · Λήξη ' +
                  p.expires_on.split('-').reverse().join('/'),
                values: { offer_link: p.link! },
              }))
          : ((data[id] ?? []) as LeadMeeting[])
              .filter(
                (e) =>
                  e.stage === 'Ραντεβού' &&
                  eventUntil(e) > now &&
                  (template === 'reminder'
                    ? athensDay(new Date(e.starts)) === athensDay(new Date())
                    : e.kind === template),
              )
              .map((e) => ({
                label: meetingTime(e.starts) + (e.unconfirmed ? ' (City)' : ''),
                values: meetingValues(e),
              }));
        setOptions(entries);
        report(
          entries.length
            ? ''
            : offer
              ? 'Δεν βρέθηκε ενεργή προσφορά για τον πελάτη.'
              : 'Δεν βρέθηκε αντίστοιχη συνάντηση. Συμπλήρωσε τα πεδία παρακάτω.',
        );
      })
      .catch(() => {
        if (!controller.signal.aborted)
          report(
            offer
              ? 'Δεν φορτώθηκαν οι προσφορές.'
              : 'Δεν φορτώθηκε το ημερολόγιο. Συμπλήρωσε τα πεδία παρακάτω.',
          );
      });
    return () => controller.abort();
  }, [source, id, offer, meeting, template]);

  if (!fields.length) return null;
  return (
    <div className="template-fields">
      {hint && (meeting || offer) && <small role="status">{hint}</small>}
      {offer && (
        <label>
          Ενεργή προσφορά
          <select
            value={values.offer_link ?? ''}
            onChange={(e) => change({ ...values, offer_link: e.target.value })}
          >
            <option value="">Επίλεξε προσφορά</option>
            {options.map((o) => (
              <option key={o.values.offer_link} value={o.values.offer_link}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {meeting &&
        options.map((o, i) => (
          <button
            type="button"
            className="button button-outline"
            key={i}
            onClick={() => change({ ...values, ...o.values })}
          >
            Συμπλήρωση από Calendar · {o.label}
          </button>
        ))}
      {fields
        .filter((f) => f !== 'offer_link')
        .map((field) => {
          const [label, type] = templateFields[field];
          return (
            <label key={field} className={type === 'date' || type === 'time' ? 'short-field' : ''}>
              {label}
              {type === 'date' ? (
                <CityDateInput clearIncomplete value={values[field] ?? ''}
                  onValueChange={iso => change({ ...values, [field]: iso })} />
              ) : <input
                type={type}
                maxLength={1500}
                placeholder={type === 'url' ? 'https://…' : undefined}
                value={values[field] ?? ''}
                onChange={(e) => change({ ...values, [field]: e.target.value })}
              />}
            </label>
          );
        })}
    </div>
  );
}

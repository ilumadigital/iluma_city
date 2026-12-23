'use client';
import { useEffect, useState } from 'react';
import type { Candidate } from '@/lib/city-deposit-match';

type Line = { label: string; cents: string; date: string };
type Matches = { client: string; message?: string; options: Candidate[] };
const day = (date: string) => date.split('-').reverse().join('/');
const euros = new Intl.NumberFormat('el-GR', { style: 'currency', currency: 'EUR' });

export function useDepositMatches(client: string, lines: Line[]) {
  const [data, set] = useState<Matches>();
  const [chosen, pick] = useState<Record<string, string>>({});
  const [attempt, refresh] = useState(0);
  useEffect(() => {
    set(undefined);
    pick({});
    if (!client) return;
    const controller = new AbortController();
    void fetch('/api/city/financial?matchDeposit=1&client=' + encodeURIComponent(client), {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((value) => {
        if (!controller.signal.aborted) set({ ...value, client });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          set({
            client,
            options: [],
            message: 'Δεν ήταν δυνατός ο έλεγχος. Μπορείς να συνεχίσεις χωρίς αντιστοίχιση.',
          });
      });
    return () => controller.abort();
  }, [client, attempt]);
  if (!client) return { busy: false, view: null, marks: [] };
  if (data?.client !== client)
    return { busy: true, view: <p role="status">Αναζήτηση στο τοπικό αρχείο myDATA…</p>, marks: [] };
  const keys = lines.map((l, i) => [client, i, l.cents, l.date].join(':'));
  const choices = lines.map((l) =>
    data.options
      .filter((o) => o.cents === l.cents)
      .sort(
        (a, b) =>
          Math.abs(Date.parse(l.date) - Date.parse(a.date)) -
          Math.abs(Date.parse(l.date) - Date.parse(b.date)),
      ),
  );
  const marks = keys.map((key, i) => choices[i].find((o) => o.mark === chosen[key])?.mark ?? null);
  const title = (o: Candidate) => o.label + ' · ' + day(o.date) + ' · MARK ' + o.mark;
  const view = (
    <section className="deal-box deposit-match">
      <div>
        <h3>Αντιστοίχιση με myDATA</h3>
        <button type="button" className="button button-outline" onClick={() => refresh((a) => a + 1)}>
          Νέος έλεγχος
        </button>
      </div>
      {data.message ? (
        <p role="status">{data.message}</p>
      ) : !choices.some((c) => c.length) ? (
        <p role="status">Δεν βρέθηκε ανεξόφλητο τιμολόγιο του πελάτη με ακριβώς το ίδιο ποσό.</p>
      ) : (
        <>
          <p>Επίλεξε ποια κατάθεση θα συνδεθεί με τιμολόγιο κατά την οριστικοποίηση.</p>
          {lines.map((line, i) => {
            const options = choices[i],
              key = keys[i];
            const select = (value: string) => pick((current) => ({ ...current, [key]: value }));
            const used = (o: Candidate) => marks.some((m, index) => m === o.mark && i !== index);
            return (
              <div key={key} className="deposit-row">
                <b>
                  {line.label} · {euros.format(Number(line.cents) / 100)} · {day(line.date)}
                </b>
                {!options.length ? (
                  <small>Δεν βρέθηκε αντιστοίχιση</small>
                ) : options.length === 1 ? (
                  <label className="deal-check">
                    <input
                      type="checkbox"
                      checked={!!marks[i]}
                      disabled={used(options[0])}
                      onChange={(e) => select(e.target.checked ? options[0].mark : '')}
                    />
                    {title(options[0])}
                    {used(options[0]) ? ' · Επιλέχθηκε σε άλλη δόση' : ''}
                  </label>
                ) : (
                  <label>
                    {options.length} τιμολόγια με το ίδιο ποσό
                    <select value={marks[i] ?? ''} onChange={(e) => select(e.target.value)}>
                      <option value="">Χωρίς αντιστοίχιση</option>
                      {options.map((o) => (
                        <option disabled={used(o)} value={o.mark} key={o.mark}>
                          {title(o)}
                          {used(o) ? ' · Επιλέχθηκε' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            );
          })}
        </>
      )}
    </section>
  );
  return { busy: false, view, marks };
}

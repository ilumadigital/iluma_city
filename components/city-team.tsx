'use client';
import {useLiveVersion,useCityLive} from './city-live';
import { useEffect, useState, useRef } from 'react';
import Link from 'next/link';

const roles: Record<string, string> = {
  viewer: 'Ανάγνωση',
  sales: 'Πωλήσεις',
  operations: 'Οργάνωση',
  finance: 'Οικονομικά',
  admin: 'Διαχείριση',
};
const actions: Record<string, string> = {
  invite: 'Πρόσκληση',
  accept: 'Αποδοχή',
  remove: 'Αφαίρεση',
  role: 'Αλλαγή ρόλου',
  revoke: 'Ανάκληση',
};
const roleOptions = Object.entries(roles).map(([v, n]) => (
  <option key={v} value={v}>
    {n}
  </option>
));
type Member = { user: string; role: string; protected: boolean; name?: string; email?: string };
type Team = {
  role: string;
  actor: string;
  members: Member[];
  pending: { id: string; email: string; role: string; expires: string }[];
  history: {
    action: string;
    actor: string;
    subject: string;
    old_role: string;
    new_role: string;
    at: string;
  }[];
};
type EventRow = { id: string; title: string; label: string; at: string; path: string | null; seen: boolean };
const label = (m: Member) => m.name || m.email || m.user;
const when = (date: string) =>
  new Date(date).toLocaleString('el-GR', {
    timeZone: 'Europe/Athens',
    dateStyle: 'short',
    timeStyle: 'short',
  });
const path = '/api/city/team';
async function request(input?: unknown, suffix = '') {
  const r = await fetch(path + suffix, {
    method: input ? 'POST' : 'GET',
    cache: 'no-store',
    ...(input ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) } : {}),
  });
  const body = await r.json();
  if (!r.ok) throw Error(body.error || 'Η ενέργεια δεν ολοκληρώθηκε.');
  return body;
}

export function TeamPanel() {
  const [team, setTeam] = useState<Team>(),
    [busy, lock] = useState(false),
    [error, fail] = useState(''),
    [ok, message] = useState(''),
    [link, setLink] = useState('');
  async function run(input?: Record<string, unknown>) {
    lock(true);
    fail('');
    message('');
    setLink('');
    try {
      if (input) {
        const result = await request(input);
        if (result.token) setLink(location.origin + '/join#' + result.token);
        message(input.action === 'notice' ? 'Η ενημέρωση καταχωρίστηκε.' : 'Η αλλαγή αποθηκεύτηκε.');
      }
      setTeam(await request());
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Αποτυχία φόρτωσης.');
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    void run();
  }, []);
  useCityLive('team',()=>{void request().then(setTeam).catch(()=>{})});
  const owner = team?.role === 'owner';
  const name = (id: string) => {
    const m = team?.members.find((m) => m.user === id);
    return m ? label(m) : id;
  };
  return (
    <div className="city-team-box">
      <h3>Ομάδα και πρόσβαση</h3>
      {error && <p role="alert">{error}</p>}
      {ok && <p role="status">{ok}</p>}
      <button type="button" className="button button-outline" disabled={busy} onClick={() => run()}>
        Ανανέωση
      </button>
      {team && (
        <>
          <p>
            {team.members.length} μέλη · {owner ? 'Owner' : 'Admin'} ·{' '}
            <Link href="/to-do">Προφίλ και στόχος κλήσεων</Link>
          </p>
          {owner && (
            <form
              className="city-financial-form"
              onSubmit={(e) => {
                e.preventDefault();
                const f = Object.fromEntries(new FormData(e.currentTarget));
                if (
                  confirm(
                    'Δημιουργία πρόσκλησης για ' +
                      f.email +
                      ' με ρόλο ' +
                      roles[String(f.role)] +
                      '; Προηγούμενη πρόσκληση για το ίδιο email ακυρώνεται.',
                  )
                )
                  void run({ action: 'invite', ...f });
              }}
            >
              <label>
                Email συνεργάτη
                <input type="email" name="email" required maxLength={254} />
              </label>
              <label>
                Πρόσβαση<select name="role">{roleOptions}</select>
              </label>
              <button className="button button-green" disabled={busy}>
                Δημιουργία πρόσκλησης
              </button>
            </form>
          )}
          {link && (
            <div role="note">
              Ο σύνδεσμος εμφανίζεται μία φορά και ισχύει 48 ώρες. Δώσε τον μόνο στον παραλήπτη. Δεν στάλθηκε
              email.
              <input
                style={{ width: '100%' }}
                readOnly
                value={link}
                aria-label="Σύνδεσμος πρόσκλησης"
                onFocus={(e) => e.target.select()}
              />
              <button
                className="button button-outline"
                onClick={() =>
                  navigator.clipboard
                    .writeText(link)
                    .then(() => message('Αντιγράφηκε.'))
                    .catch(() => fail('Επίλεξε και αντέγραψε τον σύνδεσμο.'))
                }
              >
                Αντιγραφή
              </button>
            </div>
          )}
          {team.pending.length > 0 && <h4>Σε αναμονή</h4>}
          {team.pending.map((p) => (
            <div key={p.id}>
              {p.email} · {roles[p.role]} · έως {when(p.expires)}{' '}
              {owner && (
                <button
                  className="button button-outline"
                  disabled={busy}
                  onClick={() => {
                    if (confirm('Ανάκληση πρόσκλησης;')) void run({ action: 'revoke', target: p.id });
                  }}
                >
                  Ανάκληση
                </button>
              )}
            </div>
          ))}
          <h4>Μέλη</h4>
          {team.members.map((m) => (
            <div className="city-client-actions" key={m.user}>
              <b>
                {label(m)} {m.user === team.actor ? '(εσύ)' : ''}
              </b>
              {m.name && m.email && <small>{m.email}</small>}
              {owner && !m.protected ? (
                <>
                  <select
                    aria-label={'Ρόλος ' + label(m)}
                    disabled={busy}
                    value={m.role}
                    onChange={(e) => {
                      if (confirm('Αλλαγή πρόσβασης για ' + label(m) + ' σε ' + roles[e.target.value] + ';'))
                        void run({ action: 'role', target: m.user, previous: m.role, role: e.target.value });
                    }}
                  >
                    {roleOptions}
                  </select>
                  <button
                    className="button button-outline"
                    disabled={busy}
                    onClick={() => {
                      if (
                        confirm(
                          'Αφαίρεση πρόσβασης στο CITY για ' +
                            label(m) +
                            '; Οι εργασίες θα μείνουν χωρίς ανάθεση.',
                        )
                      )
                        void run({ action: 'remove', target: m.user, previous: m.role });
                    }}
                  >
                    Αφαίρεση
                  </button>
                </>
              ) : (
                <span>{roles[m.role] || m.role}</span>
              )}
            </div>
          ))}
          <h4>Εσωτερική ενημέρωση</h4>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = Object.fromEntries(new FormData(e.currentTarget));
              if (
                confirm(
                  'Δημοσίευση ενημέρωσης για ' + (f.target ? name(String(f.target)) : 'όλη την ομάδα') + ';',
                )
              ) {
                void run({ ...f, action: 'notice' });
                e.currentTarget.reset();
              }
            }}
          >
            <div className="city-financial-form">
              <label>
                Προς
                <select name="target">
                  <option value="">Όλη την ομάδα</option>
                  {team.members.map((m) => (
                    <option key={m.user} value={m.user}>
                      {label(m)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Ενημέρωση
                <textarea name="body" maxLength={700} required />
              </label>
            </div>
            <button disabled={busy} className="button button-outline">
              Δημοσίευση στο CITY
            </button>
          </form>
          <details>
            <summary>Ιστορικό πρόσβασης</summary>
            {team.history.map((h) => (
              <p key={h.at}>
                {when(h.at)} · {name(h.actor)} · {actions[h.action]} · {name(h.subject)} {h.old_role}{' '}
                {h.new_role}
              </p>
            ))}
          </details>
        </>
      )}
    </div>
  );
}

export function CityInbox() {
  const modal = useRef<HTMLDialogElement>(null),
    serial = useRef(0);
  const [data, set] = useState<{ items: EventRow[]; unread: number }>(),
    [only, toggle] = useState(false),
    [error, fail] = useState('');
  const [rev, tick] = useState(0);
  const liveRevision=useLiveVersion('work team proposals documents bank');
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      if (document.hidden) return;
      const version = ++serial.current;
      try {
        const response = await request(undefined, '?inbox=' + (only ? 'unread' : 'all'));
        if (active && version === serial.current) {
          set(response);
          fail('');
        }
      } catch {
        if (active && version === serial.current) {
          set(undefined);
          fail('Δεν φορτώθηκαν οι ειδοποιήσεις.');
        }
      }
    };
    void refresh();
    const t = setInterval(refresh, 90000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      clearInterval(t);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [liveRevision,only, rev]);
  async function seen(ids: string[]) {
    try {
      await request({ action: 'seen', ids });window.dispatchEvent(new Event('city-refresh'));
      tick((n) => n + 1);
    } catch {
      fail('Δεν αποθηκεύτηκε η αλλαγή.');
    }
  }
  return (
    <>
      <button
        className="button-icon city-alert-trigger"
        aria-label={'Ειδοποιήσεις · ' + (data?.unread || 0)}
        onClick={() => {
          modal.current?.showModal();
          tick((n) => n + 1);
        }}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M5 10a7 7 0 1 1 14 0c0 3 1 5 2 7H3c1-2 2-4 2-7M10 20q2 3 4 0" />
        </svg>
        {!!data?.unread && <b>{data.unread > 99 ? '99+' : data.unread}</b>}
      </button>
      <dialog ref={modal} className="city-alert-panel" aria-label="Ειδοποιήσεις">
        <div className="city-client-actions">
          <h2>Ειδοποιήσεις</h2>
          <button className="button button-outline" onClick={() => modal.current?.close()}>
            Κλείσιμο
          </button>
        </div>
        <button type="button" data-device-setup className="button button-green" onClick={()=>{
          modal.current?.close();
          window.dispatchEvent(new Event('city-devices'));
        }}>Ειδοποιήσεις & εγκατάσταση</button>
        <label>
          <input type="checkbox" checked={only} onChange={(e) => toggle(e.target.checked)} /> Μόνο αδιάβαστες
        </label>
        {!!data?.unread && (
          <button
            className="button button-outline"
            onClick={() => seen(data.items.filter((x) => !x.seen).map((x) => x.id))}
          >
            Ανάγνωση όσων εμφανίζονται
          </button>
        )}
        {error && <p role="alert">{error}</p>}
        {data && !data.items.length && <p>Δεν υπάρχουν ειδοποιήσεις.</p>}
        {data?.items.map((x) => (
          <article key={x.id} className={x.seen ? '' : 'fresh'}>
            <small>
              {x.label} · {when(x.at)}
            </small>
            <p>{x.title}</p>
            {x.path && (
              <Link
                href={
                  x.path +
                  (x.path.includes('#')||['/projects', '/settings'].includes(x.path) ? '' : '?find=' + encodeURIComponent(x.title))
                }
                onClick={() => modal.current?.close()}
              >
                Άνοιγμα
              </Link>
            )}
            {!x.seen && (
              <button className="button button-outline" onClick={() => seen([x.id])}>
                Διαβάστηκε
              </button>
            )}
          </article>
        ))}
      </dialog>
    </>
  );
}

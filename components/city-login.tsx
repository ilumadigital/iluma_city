'use client';
import { CityMark } from './city-symbol';
import { useState, useRef, useEffect, type FormEvent } from 'react';
import { authClient } from '@/lib/auth-client';

type Widget = {
  render: (node: HTMLElement, config: Record<string, unknown>) => string;
  remove: (id: string) => void;
};
const widget = () => (window as Window & { turnstile?: Widget }).turnstile;
const src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

function Challenge({ siteKey, action, change }: {
  siteKey: string;
  action: 'city_entry' | 'city_login';
  change: (s: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const node = host.current!;
    let id: string | undefined,
      alive = true;
    change('');
    fail(false);
    function unavailable() {
      if (alive) {
        change('');
        fail(true);
      }
    }
    const timer = setTimeout(() => {
      if (!id) unavailable();
    }, 15000);
    function show() {
      const w = widget();
      if (!alive || id) return;
      if (!w) {
        unavailable();
        return;
      }
      clearTimeout(timer);
      try {
        id = w.render(node, {
          sitekey: siteKey,
          action,
          appearance: action === 'city_entry' ? 'always' : 'interaction-only',
          language: 'el',
          theme: 'auto',
          size: node.clientWidth < 300 ? 'compact' : 'flexible',
          'response-field': false,
          callback: (token: string) => {
            if (alive) {
              change(token);
              fail(false);
            }
          },
          'expired-callback': () => {
            if (alive) change('');
          },
          'timeout-callback': unavailable,
          'error-callback': () => {
            unavailable();
            return true;
          },
          'refresh-expired': 'auto',
          retry: 'never',
        });
      } catch {
        unavailable();
      }
    }
    let script = document.querySelector<HTMLScriptElement>('script[data-city-turnstile]');
    if (widget()) show();
    else {
      if (!script) {
        script = document.createElement('script');
        script.dataset.cityTurnstile = '1';
        script.src = src;
        script.async = true;
        document.head.appendChild(script);
      }
      script.addEventListener('load', show);
      script.addEventListener('error', unavailable);
    }
    return () => {
      alive = false;
      clearTimeout(timer);
      script?.removeEventListener('load', show);
      script?.removeEventListener('error', unavailable);
      if (id) widget()?.remove(id);
      if (!widget()) script?.remove();
    };
  }, [siteKey, action, attempt, change]);
  return (
    <div className="city-challenge" data-action={action}>
      <div ref={host} aria-label="Έλεγχος ασφαλείας Cloudflare" />
      {failed && (
        <p role="alert">
          Δεν ολοκληρώθηκε ο έλεγχος ασφαλείας.{' '}
          <button type="button" className="city-auth-link-button" onClick={() => retry((x) => x + 1)}>
            Νέα προσπάθεια
          </button>
        </p>
      )}
    </div>
  );
}

export function CityEntry({ siteKey }: { siteKey: string | null }) {
  const [token, setToken] = useState('');
  const [state, setState] = useState<'checking' | 'ready' | 'failed'>('checking');

  useEffect(() => {
    if (state !== 'checking' || (siteKey && !token)) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    let active = true;
    async function verify() {
      try {
        const response = await fetch('/api/city/login-check', {
          method: 'POST',
          credentials: 'same-origin',
          headers: token ? { 'x-captcha-response': token } : {},
          redirect: 'error',
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = await response.json();
        if (active) setState(response.ok && data.allowed === true ? 'ready' : 'failed');
      } catch {
        if (active) setState('failed');
      } finally { clearTimeout(timeout); }
    }
    void verify();
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [siteKey, token, state]);

  return (
    <main className="city-auth-shell" data-city-entry="">
      <section className="city-auth-card">
        <p className="city-auth-brand"><CityMark /></p>
        {state === 'ready' ? <>
          <h1>Απαιτείται σύνδεση</h1>
          <p>Συνδέσου με τον λογαριασμό της ομάδας σου.</p>
          {/* A full navigation lets the server verify the HttpOnly approval before returning the form. */}
          <a className="city-auth-primary" href="/login">Κάντε κλικ για σύνδεση</a>
        </> : <>
          <h1>Έλεγχος ασφαλείας</h1>
          {state === 'failed' ? <>
            <p role="alert">Δεν ολοκληρώθηκε η επαλήθευση. Δοκίμασε ξανά.</p>
            <button type="button" className="city-auth-primary" onClick={() => {
              setToken('');
              setState('checking');
            }}>Νέα προσπάθεια</button>
          </> : <>
            <p role="status">{token ? 'Ολοκληρώνουμε τον έλεγχο…' : 'Το Cloudflare επαληθεύει ότι είσαι άνθρωπος.'}</p>
            {siteKey && <Challenge action="city_entry" siteKey={siteKey} change={setToken} />}
          </>}
        </>}
      </section>
    </main>
  );
}

export function CityLogin({ siteKey, validFor }: { siteKey: string | null; validFor: number }) {
  const [expired, expire] = useState(false);
  useEffect(() => {
    const timeout = setTimeout(() => expire(true), validFor);
    const recheck = (event: PageTransitionEvent) => {
      if (event.persisted) expire(true);
    };
    window.addEventListener('pageshow', recheck);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener('pageshow', recheck);
    };
  }, [validFor]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [token, setToken] = useState('');
  const [revision, reset] = useState(0);

  if (expired) return <CityEntry siteKey={siteKey} />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (siteKey && !token)) return;
    setMessage('');
    setBusy(true);
    try {
      const result = await authClient.signIn.email({
        email: email.trim().toLowerCase(),
        password,
        fetchOptions: { headers: siteKey ? { 'x-captcha-response': token } : {} },
      });
      if (result.error) {
        if (result.error.code === 'CITY_ENTRY_REQUIRED') {
          expire(true);
          return;
        }
        setMessage(
          result.error.status === 403
            ? 'Ο έλεγχος ασφαλείας έληξε ή απέτυχε. Δοκίμασε ξανά.'
            : result.error.status === 429
              ? 'Πολλές προσπάθειες. Περίμενε ένα λεπτό.'
              : 'Έλεγξε το email και τον κωδικό σου.',
        );
      } else {
        const second = result.data && 'twoFactorRedirect' in result.data && result.data.twoFactorRedirect;
        // The Better Auth plugin has already started navigation for enrolled accounts.
        if (!second) window.location.assign('/security');
        return;
      }
    } catch {
      setMessage('Προσωρινή αδυναμία σύνδεσης. Δοκίμασε ξανά.');
    }
    setToken('');
    reset((x) => x + 1);
    setBusy(false);
  }
  return (
    <main className="city-auth-shell">
      <section className="city-auth-card">
        <p className="city-auth-brand">
          <CityMark />
        </p>
        <h1>Σύνδεση</h1>
        <p>Συνέχισε με το εταιρικό σου email.</p>
        <form onSubmit={submit} className="city-auth-form">
          <label>
            Email
            <input
              name="email"
              autoComplete="username"
              type="email"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label>
            Κωδικός
            <input
              name="password"
              autoComplete="current-password"
              type="password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          {siteKey && <Challenge action="city_login" key={revision} siteKey={siteKey} change={setToken} />}
          {message && (
            <p role="alert" className="city-auth-error">
              {message}
            </p>
          )}
          <button disabled={busy || (!!siteKey && !token)} type="submit" className="city-auth-primary">
            {busy ? 'Σύνδεση…' : siteKey && !token ? 'Έλεγχος ασφαλείας…' : 'Συνέχεια'}
          </button>
        </form>
      </section>
    </main>
  );
}

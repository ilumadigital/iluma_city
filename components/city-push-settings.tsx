'use client';
import { useEffect, useState, useRef } from 'react';
import { CitySymbol } from './city-symbol';
import { CityEditor } from './city-editor';

const api = '/api/city/push';
type Info = { key: string | null; active: boolean; financial: boolean };
async function request(action?: string, subscription?: PushSubscription) {
  const response = await fetch(api, {
    cache: 'no-store',
    ...(subscription
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, subscription }),
        }
      : {}),
  });
  if (!response.ok)
    throw Error('Δεν επιβεβαιώθηκε η σύνδεση του κινητού. Έλεγξε το δίκτυο και δοκίμασε ξανά.');
  return (await response.json()) as Info;
}
export async function registerCity() {
  if (!('serviceWorker' in navigator)) return;
  await navigator.serviceWorker.register('/city-sw.js', { scope: '/', updateViaCache: 'none' });
  return navigator.serviceWorker.ready;
}
export async function disableCityPush() {
  const registration = await navigator.serviceWorker?.getRegistration('/');
  const sub = await registration?.pushManager?.getSubscription();
  if (!sub) return;
  try {
    await request('unsubscribe', sub);
  } finally {
    await sub.unsubscribe();
    saveStatus(false);
  }
}

type Platform = 'ios' | 'android' | 'desktop';

const installed = () =>
  matchMedia('(display-mode: standalone)').matches ||
  !!(navigator as Navigator & { standalone?: boolean }).standalone;
const platform = (): Platform =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    ? 'ios'
    : /Android/i.test(navigator.userAgent)
      ? 'android'
      : 'desktop';

// Register on the access screen as well, so installation never depends on a signed-in route.
export function InstallListener() {
  useEffect(() => {
    void registerCity().catch(() => {});
  }, []);
  return null;
}

function installationHint(device: Platform) {
  const ua = navigator.userAgent;
  if (device === 'ios') {
    if (/CriOS|FxiOS|EdgiOS|Instagram|FBAN|FBAV/.test(ua))
      return 'Άνοιξε το ILUMA CRM στο Safari και πάτησε Κοινή χρήση → Προσθήκη στην οθόνη Αφετηρίας.';
    return 'Κοινή χρήση → Προσθήκη στην οθόνη Αφετηρίας → Προσθήκη.';
  }
  if (device === 'android') {
    if (/SamsungBrowser/.test(ua)) return 'Μενού → Προσθήκη σελίδας → Αρχική οθόνη.';
    if (/; wv\)|Instagram|FBAN|FBAV/.test(ua)) return 'Άνοιξε το ILUMA CRM στο Chrome για εγκατάσταση.';
    return 'Μενού ⋮ → Προσθήκη στην αρχική οθόνη → Εγκατάσταση.';
  }
  if (/Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua))
    return 'Στο Safari επίλεξε Αρχείο → Προσθήκη στο Dock.';
  if (/Firefox/.test(ua))
    return 'Χρησιμοποίησε το εικονίδιο εγκατάστασης στη γραμμή διευθύνσεων, αν εμφανίζεται.';
  return 'Επίλεξε το εικονίδιο εγκατάστασης στη γραμμή διευθύνσεων, αν είναι διαθέσιμο.';
}
const deniedHint = {
  ios: 'Ρυθμίσεις → Ειδοποιήσεις → ILUMA CRM → Να επιτρέπονται ειδοποιήσεις.',
  android:
    'Στις ρυθμίσεις του ιστοτόπου επίτρεψε τις ειδοποιήσεις. Έλεγξε και τις άδειες ειδοποιήσεων της εφαρμογής στο Android.',
  desktop: 'Άνοιξε τα δικαιώματα του ιστοτόπου και επίτρεψε τις ειδοποιήσεις για το ILUMA CRM.',
};
export function DeviceSetup({ home }: { home: boolean }) {
  const [open, show] = useState(false),
    [busy, lock] = useState(false);
  const [banner, offer] = useState(false);
  useEffect(() => {
    function launch() {
      show(true);
    }
    function refresh() {
      try {
        offer(
          home &&
            !sessionStorage.getItem('city-later') &&
            (!!window.cityInstall ||
              (!installed() && platform() === 'ios') ||
              !('Notification' in window) ||
              Notification.permission !== 'granted' ||
              !localStorage.getItem('city-push-ready')),
        );
      } catch {
        offer(home);
      }
    }
    refresh();
    // A previous permission is not proof that the subscription still exists for this account.
    let alive = true;
    if (
      home &&
      'Notification' in window &&
      Notification.permission === 'granted' &&
      'serviceWorker' in navigator
    ) {
      void (async () => {
        if (!localStorage.getItem('city-push-ready')) return;
        const registration = await registerCity();
        const sub = await registration?.pushManager?.getSubscription();
        const active = sub && (await request('status', sub)).active;
        if (alive && !active) saveStatus(false);
      })().catch(() => {});
    }
    window.addEventListener('city-devices', launch);
    window.addEventListener('city-push-updated', refresh);
    window.addEventListener('city-install', refresh);
    return () => {
      alive = false;
      window.removeEventListener('city-devices', launch);
      window.removeEventListener('city-push-updated', refresh);
      window.removeEventListener('city-install', refresh);
    };
  }, [home]);
  return (
    <>
      {banner && !open && (
        <aside className="city-device-strip" aria-label="Εγκατάσταση και push">
          <PushSettings
            compact
            close={() => {
              offer(false);
              try {
                sessionStorage.setItem('city-later', '1');
              } catch {}
            }}
          />
        </aside>
      )}
      {open && (
        <CityEditor title="Ειδοποιήσεις & εγκατάσταση" error="" busy={busy} dismiss={() => show(false)}>
          <PushSettings pending={lock} />
        </CityEditor>
      )}
    </>
  );
}

function saveStatus(active: boolean, keepTestButton = false) {
  try {
    if (active) localStorage.setItem('city-push-ready', '1');
    else localStorage.removeItem('city-push-ready');
  } catch {}
  if (!keepTestButton) window.dispatchEvent(new Event('city-push-updated'));
}

export function PushSettings({
  pending,
  compact = false,
  close,
}: { pending?: (value: boolean) => void; compact?: boolean; close?: () => void } = {}) {
  const [device, detect] = useState<Platform>();
  const [standalone, stand] = useState(false),
    [installable, allowInstall] = useState(false);
  const [info, set] = useState<Info>(),
    [busy, lock] = useState(false);
  const [permission, permit] = useState<NotificationPermission>(),
    [message, note] = useState('');
  const [problem, fail] = useState(''),
    [revision, recheck] = useState(0);
  const reg = useRef<ServiceWorkerRegistration | undefined>(undefined);
  const working = useRef(false);
  useEffect(() => {
    let alive = true;
    const update = () => {
      allowInstall(!!window.cityInstall);
      stand(installed() || !!window.cityInstalled);
      detect(platform());
    };
    update();
    const refresh = () => {
      if (!working.current && document.visibilityState === 'visible') recheck((n) => n + 1);
    };
    const check = async () => {
      fail('');
      if (platform() === 'ios' && !installed()) return;
      if (!window.isSecureContext) throw Error('Άνοιξε το ILUMA CRM μέσω HTTPS για να επιτρέψεις ειδοποιήσεις.');
      if (!('serviceWorker' in navigator) || !('Notification' in window) || !('PushManager' in window))
        throw Error('Ο browser δεν υποστηρίζει Web Push σε αυτή τη συσκευή.');
      permit(Notification.permission);
      const registration = await registerCity();
      if (!registration?.pushManager)
        throw Error('Δεν βρέθηκε υπηρεσία ειδοποιήσεων. Έλεγξε τις ρυθμίσεις του browser.');
      const sub = await registration.pushManager.getSubscription();
      const data = await request('status', sub || undefined);
      if (alive && !working.current) {
        reg.current = registration;
        set(data);
        saveStatus(data.active && Notification.permission === 'granted');
      }
    };
    void check().catch((e) => {
      if (alive) fail(e.message || 'Δεν ολοκληρώθηκε ο έλεγχος.');
    });
    const mode = matchMedia('(display-mode: standalone)');
    mode.addEventListener('change', refresh);
    window.addEventListener('pageshow', refresh);
    window.addEventListener('city-install', update);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      alive = false;
      mode.removeEventListener('change', refresh);
      window.removeEventListener('pageshow', refresh);
      window.removeEventListener('city-install', update);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [revision]);

  async function install() {
    const prompt = window.cityInstall;
    if (!prompt) return;
    delete window.cityInstall;
    window.dispatchEvent(new Event('city-install'));
    try {
      await prompt.prompt();
      const result = await prompt.userChoice;
      if (result.outcome === 'accepted') {
        window.cityInstalled = true;
        stand(true);
      }
      note(
        result.outcome === 'accepted'
          ? 'Άνοιξε το ILUMA CRM από το νέο εικονίδιο.'
          : 'Μπορείς να κάνεις εγκατάσταση αργότερα από το μενού του browser.',
      );
    } catch {
      note('Χρησιμοποίησε το μενού εγκατάστασης του browser.');
    }
  }
  async function act(action: 'subscribe' | 'unsubscribe' | 'test') {
    const registration = reg.current;
    if (working.current || !info?.key || !registration) return;
    working.current = true;
    lock(true);
    pending?.(true);
    note('');
    try {
      if (action === 'unsubscribe') {
        await disableCityPush();
        set({ ...info, active: false });
        saveStatus(false);
        note('Οι ειδοποιήσεις απενεργοποιήθηκαν σε αυτή τη συσκευή.');
        return;
      }
      // The permission request must run inside the click, before any asynchronous work.
      if (action === 'subscribe' && Notification.permission !== 'granted') {
        const answer = await Notification.requestPermission();
        permit(answer);
        if (answer !== 'granted') {
          note(
            answer === 'denied'
              ? 'Η άδεια αποκλείστηκε. Δες τα βήματα στις ρυθμίσεις.'
              : 'Δεν δόθηκε άδεια. Μπορείς να δοκιμάσεις ξανά.',
          );
          return;
        }
      }
      let sub = await registration.pushManager.getSubscription();
      if (action === 'subscribe') {
        const old = sub?.options?.applicationServerKey;
        if (
          sub &&
          old &&
          btoa(String.fromCharCode(...new Uint8Array(old)))
            .replaceAll('+', '-')
            .replaceAll('/', '_')
            .replace(/=+$/, '') !== info.key
        ) {
          await disableCityPush();
          sub = null;
        }
        sub ??= await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: info.key,
        });
      }
      if (!sub) {
        set({ ...info, active: false });
        saveStatus(false);
        note('Η εγγραφή έληξε. Ενεργοποίησε ξανά τις ειδοποιήσεις.');
        return;
      }
      const data = await request(action, sub);
      set(data);
      saveStatus(data.active, compact && data.active);
      note(
        !data.active
          ? 'Ενεργοποίησε ξανά τις ειδοποιήσεις.'
          : action === 'test'
            ? 'Η δοκιμή στάλθηκε. Έλεγξε το κέντρο ειδοποιήσεων.'
            : 'Οι ειδοποιήσεις ενεργοποιήθηκαν. Στείλε μια δοκιμή για επιβεβαίωση.',
      );
    } catch (e) {
      permit(Notification.permission);
      note(
        e instanceof DOMException
          ? 'Ο browser δεν ολοκλήρωσε την εγγραφή. Έλεγξε τα δικαιώματα και δοκίμασε ξανά.'
          : e instanceof Error
            ? e.message
            : 'Η εγγραφή δεν ολοκληρώθηκε.',
      );
    } finally {
      working.current = false;
      lock(false);
      pending?.(false);
    }
  }
  if (!device) return <section className="city-device" aria-busy="true" />;
  const iosTab = device === 'ios' && !standalone;
  const denied = permission === 'denied';
  const active = info?.active && permission === 'granted';
  const needsCheck = !!problem || denied || !!(info && !info.key);
  const canInstall = installable && !standalone;
  const showInstall = !standalone && (iosTab || canInstall || !compact);
  return (
    <section className={'city-device' + (compact ? ' compact' : '')} aria-busy={busy}>
      {compact && (
        <button type="button" className="device-close" aria-label="Αργότερα" disabled={busy} onClick={close}>
          ×
        </button>
      )}
      {showInstall && (
        <div className="device-row">
          <img src="/cityfavicon.webp?v=3" width="40" height="40" alt="" />
          <div>
            <h3>{iosTab ? 'Το ILUMA CRM στην Αφετηρία' : 'Εφαρμογή ILUMA CRM'}</h3>
            {!canInstall && <p>{installationHint(device)}</p>}
            {iosTab && <p>Άνοιξε το ILUMA CRM από το εικονίδιο για να ενεργοποιήσεις τις ειδοποιήσεις.</p>}
          </div>
          {canInstall && (
            <button className="button button-green" type="button" onClick={install} disabled={busy}>
              <CitySymbol name="download" size={16} />
              Εγκατάσταση ILUMA CRM
            </button>
          )}
        </div>
      )}
      {!iosTab && (
        <div className="device-row">
          <span className="device-bell" data-on={!!active}>
            <svg
              width="21"
              height="21"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M18 9a6 6 0 0 0-12 0c0 6-3 6-3 9h18c0-3-3-3-3-9ZM10 21a3 3 0 0 0 4 0" />
            </svg>
          </span>
          <div>
            <h3>{active ? 'Ενεργές ειδοποιήσεις' : 'Ειδοποιήσεις'}</h3>
            {problem ? (
              <p role="alert">{problem}</p>
            ) : !info ? (
              <p role="status">Έλεγχος συσκευής…</p>
            ) : !info.key ? (
              <p>Δεν έχει ρυθμιστεί το Web Push στον διακομιστή.</p>
            ) : denied ? (
              <p>{deniedHint[device]}</p>
            ) : (
              <p>
                {info.financial
                  ? 'Ημερολόγιο, leads, προθεσμίες, μετατροπές, αποδοχές προσφορών, εισπράξεις και εκκρεμή τιμολόγια. Οι διαχειριστές ενημερώνονται και για νέα τιμολόγια εσόδων. Οι προεπισκοπήσεις μπορεί να δείχνουν ονόματα και ποσά στην κλειδωμένη οθόνη.'
                  : 'Ημερολόγιο, νέα leads, υπενθυμίσεις στις 8 και στις 2 ώρες και μετατροπές σε πελάτες. Στην κλειδωμένη οθόνη μπορεί να εμφανίζονται ονόματα.'}
              </p>
            )}
          </div>
          {needsCheck ? (
            <button
              type="button"
              className="button button-outline"
              disabled={busy}
              onClick={() => {
                note('');
                recheck((n) => n + 1);
              }}
            >
              Νέος έλεγχος
            </button>
          ) : (
            info?.key && (
              <div className="device-actions">
                {active && (
                  <button
                    type="button"
                    className="button button-outline"
                    disabled={busy}
                    onClick={() => act('test')}
                  >
                    Δοκιμή ειδοποίησης
                  </button>
                )}
                {(!compact || !active) && (
                  <button
                    type="button"
                    disabled={busy}
                    className={'button ' + (active ? 'button-outline' : 'button-green')}
                    onClick={() => act(active ? 'unsubscribe' : 'subscribe')}
                  >
                    {active ? 'Απενεργοποίηση' : 'Ενεργοποίηση ειδοποιήσεων'}
                  </button>
                )}
              </div>
            )
          )}
        </div>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}

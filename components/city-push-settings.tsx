'use client';
import { useEffect, useState, useRef } from 'react';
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

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};
type Platform = 'ios' | 'android' | 'desktop';
let installer: InstallPrompt | undefined;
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

// Keep the one-shot install event across route transitions, including sign-in.
export function InstallListener() {
  useEffect(() => {
    const capture = (event: Event) => {
      event.preventDefault();
      installer = event as InstallPrompt;
      window.dispatchEvent(new Event('city-install'));
    };
    const clear = () => {
      installer = undefined;
      window.dispatchEvent(new Event('city-install'));
    };
    window.addEventListener('beforeinstallprompt', capture);
    window.addEventListener('appinstalled', clear);
    return () => {
      window.removeEventListener('beforeinstallprompt', capture);
      window.removeEventListener('appinstalled', clear);
    };
  }, []);
  return null;
}
export function DeviceSetup({ home }: { home: boolean }) {
  const [open, show] = useState(false),
    [banner, offer] = useState(false);
  const [busy, lock] = useState(false);
  useEffect(() => {
    const launch = () => show(true);
    const check = () => {
      try {
        offer(
          home &&
            !sessionStorage.getItem('city-later') &&
            (!('Notification' in window) ||
              Notification.permission !== 'granted' ||
              !localStorage.getItem('city-push-ready')),
        );
      } catch {
        offer(home);
      }
    };
    check();
    window.addEventListener('city-devices', launch);
    window.addEventListener('city-push-updated', check);
    window.addEventListener('city-install', check);
    return () => {
      window.removeEventListener('city-devices', launch);
      window.removeEventListener('city-push-updated', check);
      window.removeEventListener('city-install', check);
    };
  }, [home]);
  return (
    <>
      {banner && (
        <aside className="city-setup-banner">
          <img src="/cityfavicon.webp" alt="" width="44" height="44" />
          <div>
            <strong>Το CITY στη συσκευή σου</strong>
            <p>Πρόσθεσε την εφαρμογή και επίλεξε αν θέλεις να λαμβάνεις ειδοποιήσεις.</p>
          </div>
          <button className="button button-green" onClick={() => show(true)}>
            Ειδοποιήσεις & εγκατάσταση
          </button>
          <button
            className="button button-outline"
            onClick={() => {
              offer(false);
              try {
                sessionStorage.setItem('city-later', '1');
              } catch {}
            }}
          >
            Αργότερα
          </button>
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

const guidance = {
  ios: {
    name: 'iPhone ή iPad',
    install: (
      <>
        <li>Σε iOS ή iPadOS 16.4 και νεότερο, άνοιξε το CITY στο Safari.</li>
        <li>
          Πάτησε <b>Κοινή χρήση → Προσθήκη στην οθόνη Αφετηρίας</b>. Αν λείπει, έλεγξε την «Επεξεργασία
          ενεργειών».
        </li>
        <li>Άφησε ενεργό το «Άνοιγμα ως εφαρμογής ιστού», αν εμφανίζεται, και πάτησε «Προσθήκη».</li>
        <li>Κλείσε την καρτέλα. Άνοιξε το CITY από το νέο εικονίδιο και συνδέσου.</li>
      </>
    ),
    fix: 'Πήγαινε στις Ρυθμίσεις → Ειδοποιήσεις → CITY και ενεργοποίησε τις ειδοποιήσεις. Έλεγξε και τη Συγκέντρωση. Αν λείπει το CITY, άνοιξέ το από την Αφετηρία και ζήτησε άδεια μέσα στην εφαρμογή.',
  },
  android: {
    name: 'Android',
    install: (
      <>
        <li>Άνοιξε το CITY στο Chrome. Αν είσαι μέσα σε άλλη εφαρμογή, επίλεξε «Άνοιγμα στο Chrome».</li>
        <li>Πάτησε ⋮ → Προσθήκη στην αρχική οθόνη → Εγκατάσταση ή «Εγκατάσταση εφαρμογής».</li>
        <li>
          Άνοιξε το CITY από το εικονίδιο και συνδέσου. Μπορείς επίσης να ενεργοποιήσεις τις ειδοποιήσεις μέσα
          στο Chrome.
        </li>
      </>
    ),
    fix: 'Στο Chrome πάτησε το εικονίδιο δίπλα στη διεύθυνση → Δικαιώματα → Ειδοποιήσεις → Να επιτρέπεται. Στις Ρυθμίσεις Android → Εφαρμογές → CITY ή Chrome → Ειδοποιήσεις, έλεγξε ότι επιτρέπονται. Έλεγξε και το «Μην ενοχλείτε».',
  },
  desktop: {
    name: 'Υπολογιστής',
    install: (
      <>
        <li>
          Στο Chrome ή Edge χρησιμοποίησε το εικονίδιο εγκατάστασης στη γραμμή διευθύνσεων ή το μενού του
          browser, εφόσον είναι διαθέσιμο.
        </li>
        <li>
          Στο Safari σε πρόσφατο macOS επίλεξε Αρχείο → Προσθήκη στο Dock. Μπορείς και να συνεχίσεις μέσα στον
          browser.
        </li>
      </>
    ),
    fix: 'Άνοιξε τα δικαιώματα του CITY στον browser και επίτρεψε τις ειδοποιήσεις. Έλεγξε στις ρυθμίσεις ειδοποιήσεων του υπολογιστή ότι ο browser έχει άδεια.',
  },
};

function saveStatus(active: boolean) {
  try {
    if (active) localStorage.setItem('city-push-ready', '1');
    else localStorage.removeItem('city-push-ready');
  } catch {}
  window.dispatchEvent(new Event('city-push-updated'));
}

export function PushSettings({ pending }: { pending?: (value: boolean) => void } = {}) {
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
      allowInstall(!!installer);
      stand(installed());
      detect(platform());
    };
    update();
    const refresh = () => {
      if (!working.current && document.visibilityState === 'visible') recheck((n) => n + 1);
    };
    const check = async () => {
      fail('');
      if (platform() === 'ios' && !installed()) return;
      if (!window.isSecureContext) throw Error('Άνοιξε το CITY μέσω HTTPS για να επιτρέψεις ειδοποιήσεις.');
      if (!('serviceWorker' in navigator) || !('Notification' in window) || !('PushManager' in window))
        throw Error('Ο browser δεν υποστηρίζει Web Push σε αυτή τη συσκευή. Δες τις οδηγίες παρακάτω.');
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
    window.addEventListener('city-install', update);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      alive = false;
      window.removeEventListener('city-install', update);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [revision]);

  async function install() {
    const prompt = installer;
    if (!prompt) return;
    installer = undefined;
    window.dispatchEvent(new Event('city-install'));
    try {
      await prompt.prompt();
      const result = await prompt.userChoice;
      note(
        result.outcome === 'accepted'
          ? 'Άνοιξε το CITY από το νέο εικονίδιο.'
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
      saveStatus(data.active);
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
  const iosTab = device === 'ios' && !standalone;
  const denied = permission === 'denied';
  const active = info?.active && permission === 'granted';
  return (
    <section className="city-device">
      <h3>Ειδοποιήσεις συσκευής</h3>
      {device && (
        <small>
          {guidance[device].name} · {standalone ? 'Άνοιγμα από την εφαρμογή' : 'Άνοιγμα από τον browser'}
        </small>
      )}
      {iosTab ? (
        <b>Στο iPhone και το iPad η άδεια ζητείται μέσα από την εφαρμογή στην Αφετηρία.</b>
      ) : problem ? (
        <p role="alert">{problem}</p>
      ) : !info ? (
        <p role="status">Έλεγχος συσκευής…</p>
      ) : (
        <>
          <b>
            {!info.key
              ? 'Λείπει η ρύθμιση Web Push στον διακομιστή. Ενημέρωσε τον διαχειριστή.'
              : denied
                ? 'Έχεις αποκλείσει τις ειδοποιήσεις.'
                : active
                  ? 'Ενεργές σε αυτή τη συσκευή'
                  : 'Ανενεργές σε αυτή τη συσκευή'}
          </b>
          <p>Νέο lead και ειδοποίηση στις 8 και στις 2 ώρες πριν τη λήξη.</p>
          {info.financial && (
            <p>Καταθέσεις, πληρωμές και μία υπενθύμιση ανά εκκρεμές τιμολόγιο από τις 09:00 ώρα Αθήνας.</p>
          )}
          {info.key && !denied && (
            <div className="city-client-actions">
              {active && (
                <button
                  type="button"
                  className="button button-green"
                  disabled={busy}
                  onClick={() => act('test')}
                >
                  Δοκιμή ειδοποίησης
                </button>
              )}
              <button
                type="button"
                className={'button ' + (active ? 'button-outline' : 'button-green')}
                disabled={busy}
                onClick={() => act(active ? 'unsubscribe' : 'subscribe')}
              >
                {active ? 'Απενεργοποίηση' : 'Ενεργοποίηση ειδοποιήσεων'}
              </button>
            </div>
          )}
        </>
      )}
      {denied && device && <p>{guidance[device].fix}</p>}
      {(denied || problem || (!iosTab && info && !info.key)) && (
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
      )}
      {message && <p role="status">{message}</p>}
      {installable && !standalone && (
        <button type="button" className="button button-outline" onClick={install}>
          Εγκατάσταση CITY
        </button>
      )}
      {device && (
        <>
          <h3>Οδηγίες εγκατάστασης και άδειας</h3>
          {[device, ...(Object.keys(guidance) as Platform[]).filter((key) => key !== device)].map((key) => (
            <details key={key} open={key === device && !standalone && !active}>
              <summary>{guidance[key].name}</summary>
              <ol>
                {guidance[key].install}
                <li>
                  Πάτησε το καμπανάκι → Ειδοποιήσεις & εγκατάσταση → Ενεργοποίηση ειδοποιήσεων. Επίλεξε «Να
                  επιτρέπεται» όταν ζητηθεί άδεια.
                </li>
                <li>Πάτησε «Δοκιμή ειδοποίησης» και έλεγξε αν έφτασε.</li>
              </ol>
              <p>
                <b>Αν δεν εμφανίζεται η ειδοποίηση</b>
              </p>
              <p>{guidance[key].fix} Μετά επέστρεψε στο CITY και κάνε νέο έλεγχο.</p>
            </details>
          ))}
        </>
      )}
    </section>
  );
}

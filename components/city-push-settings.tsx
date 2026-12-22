'use client';
import { useEffect, useState } from 'react';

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
  }
}
export function PushSettings() {
  const [info, set] = useState<Info>(),
    [busy, lock] = useState(false),
    [message, note] = useState('');
  const [install, guide] = useState(false),
    [reg, ready] = useState<ServiceWorkerRegistration>();
  useEffect(() => {
    let alive = true;
    const ios =
      /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (
      ios &&
      !matchMedia('(display-mode: standalone)').matches &&
      !(navigator as Navigator & { standalone?: boolean }).standalone
    ) {
      guide(true);
      return;
    }
    async function check() {
      if (!('Notification' in window) || !('PushManager' in window) || !window.isSecureContext)
        throw Error('Η συσκευή χρειάζεται υποστήριξη Web Push και ασφαλή σύνδεση HTTPS.');
      const registration = await registerCity();
      if (!registration) throw Error('Δεν υποστηρίζεται η εγκατάσταση.');
      const sub = await registration.pushManager.getSubscription();
      const data = await request('status', sub || undefined);
      if (alive) {
        ready(registration);
        set(data);
        if (Notification.permission === 'denied')
          note(
            'Οι ειδοποιήσεις έχουν αποκλειστεί. Επίλεξε Ρυθμίσεις → Ειδοποιήσεις → ILUMA CITY και επίτρεψέ τες.',
          );
      }
    }
    void check().catch((e) => {
      if (alive) note(e.message);
    });
    return () => {
      alive = false;
    };
  }, []);
  async function act(action: 'subscribe' | 'unsubscribe' | 'test') {
    if (!info?.key || !reg || busy) return;
    lock(true);
    note('');
    try {
      if (action === 'unsubscribe') {
        await disableCityPush();
        set({ ...info, active: false });
        return;
      }
      if (action === 'subscribe' && (await Notification.requestPermission()) !== 'granted')
        throw Error('Χρειάζεται άδεια ειδοποιήσεων. Έλεγξε τις ρυθμίσεις της συσκευής.');
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: info.key }));
      const data = await request(action, sub);
      set(data);
      if (action === 'test')
        note(
          data.active
            ? 'Η δοκιμή στάλθηκε. Αν δεν τη βλέπεις, έλεγξε τη Συγκέντρωση και τις Ειδοποιήσεις.'
            : 'Χρειάζεται επανενεργοποίηση.',
        );
    } catch (e) {
      note(e instanceof Error ? e.message : 'Η εγγραφή δεν ολοκληρώθηκε.');
    } finally {
      lock(false);
    }
  }
  return (
    <section className="city-device">
      <h3>Ειδοποιήσεις συσκευής</h3>
      {install ? (
        <>
          <b>Εγκατάσταση στο iPhone ή iPad</b>
          <ol>
            <li>Άνοιξε το CITY στο Safari (iOS 16.4 ή νεότερο).</li>
            <li>Πάτησε Κοινή χρήση → Προσθήκη στην Αρχική οθόνη.</li>
            <li>
              Άνοιξε το CITY από το εικονίδιό του. Στις Ρυθμίσεις → Ειδοποιήσεις πάτησε «Ενεργοποίηση» και
              επίλεξε «Να επιτρέπεται».
            </li>
          </ol>
        </>
      ) : (
        info && (
          <>
            <b>
              {!info.key
                ? 'Εκκρεμεί ρύθμιση του διακομιστή'
                : info.active
                  ? 'Ενεργές σε αυτή τη συσκευή'
                  : 'Ανενεργές σε αυτή τη συσκευή'}
            </b>
            <p>Νέο lead και ειδοποίηση στις 8 και στις 2 ώρες πριν τη λήξη.</p>
            {info.financial && (
              <p>Καταθέσεις, πληρωμές και μία υπενθύμιση ανά εκκρεμές τιμολόγιο από τις 09:00 ώρα Αθήνας.</p>
            )}
            <div className="city-client-actions">
              {info.active && (
                <button className="button button-green" disabled={busy} onClick={() => act('test')}>
                  Δοκιμή ειδοποίησης
                </button>
              )}
              <button
                className={'button ' + (info.active ? 'button-outline' : 'button-green')}
                disabled={busy || !info.key}
                onClick={() => act(info.active ? 'unsubscribe' : 'subscribe')}
              >
                {info.active ? 'Απενεργοποίηση' : 'Ενεργοποίηση'}
              </button>
            </div>
          </>
        )
      )}
      <p role="status">{message}</p>
    </section>
  );
}

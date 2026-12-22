'use client';

import { useState } from 'react';
import { CityMark } from './city-symbol';

const notices = {
  ready:
    'Η σύνδεση επιτρέπεται μόνο από την Ελλάδα. Το CITY ελέγχει τη θέση σας μία φορά και δεν αποθηκεύει τις συντεταγμένες.',
  expired: 'Ο έλεγχος τοποθεσίας έληξε. Επιβεβαιώστε ξανά τη θέση σας για να συνδεθείτε.',
  locating: 'Επιτρέψτε την πρόσβαση στην τοποθεσία σας για να συνεχίσετε.',
  checking: 'Ελέγχουμε αν βρίσκεστε στην Ελλάδα.',
  denied: 'Επιτρέψτε την τοποθεσία στις ρυθμίσεις του ιστοτόπου και της συσκευής σας και δοκιμάστε ξανά.',
  unavailable: 'Δεν βρέθηκε η θέση σας. Ενεργοποιήστε τις υπηρεσίες τοποθεσίας και δοκιμάστε ξανά.',
  inaccurate: 'Η θέση σας είναι πολύ γενική. Ενεργοποιήστε την ακριβή τοποθεσία και δοκιμάστε ξανά.',
  unsupported: 'Ανοίξτε το CITY σε ασφαλή σύνδεση με πρόγραμμα περιήγησης που υποστηρίζει τοποθεσία.',
  failed: 'Δεν ολοκληρώθηκε ο έλεγχος. Ελέγξτε τη σύνδεσή σας και δοκιμάστε ξανά.',
  outside: 'Απαγορεύεται η πρόσβαση από την τοποθεσία σας.',
};

export function CityLocationGate({ expired = false }: { expired?: boolean }) {
  const [state, setState] = useState<keyof typeof notices>(expired ? 'expired' : 'ready');
  const pending = state === 'locating' || state === 'checking';

  async function check({ coords }: GeolocationPosition) {
    setState('checking');
    try {
      const response = await fetch('/api/city/login-location', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          latitude: Number(coords.latitude.toFixed(4)),
          longitude: Number(coords.longitude.toFixed(4)),
          accuracy: Math.ceil(coords.accuracy),
        }),
      });
      const result = await response.json();
      if (response.ok && result.allowed === true) {
        // Start a fresh server render with the HttpOnly cookie, even on a direct /login visit.
        window.location.replace('/login');
        return;
      }
      if (result.code === 'OUTSIDE_GREECE') setState('outside');
      else if (result.code === 'LOCATION_IMPRECISE') setState('inaccurate');
      else setState('failed');
    } catch {
      setState('failed');
    }
  }

  function locate() {
    if (pending) return;
    if (!window.isSecureContext || !navigator.geolocation) {
      setState('unsupported');
      return;
    }
    setState('locating');
    try {
      navigator.geolocation.getCurrentPosition(
        check,
        (error) => setState(error.code === error.PERMISSION_DENIED ? 'denied' : 'unavailable'),
        { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 },
      );
    } catch {
      setState('unavailable');
    }
  }

  return (
    <main className="city-auth-shell" data-city-location="">
      <section className="city-auth-card">
        <p className="city-auth-brand">
          <CityMark />
        </p>
        <h1>{state === 'outside' ? 'Δεν επιτρέπεται η σύνδεση' : 'Απαιτείται σύνδεση'}</h1>
        <p role="status">{notices[state]}</p>
        <button type="button" className="city-auth-primary" disabled={pending} onClick={locate}>
          {pending ? 'Έλεγχος τοποθεσίας…' : state === 'ready' ? 'Κάντε κλικ για σύνδεση' : 'Νέα προσπάθεια'}
        </button>
      </section>
    </main>
  );
}

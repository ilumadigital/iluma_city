'use client';
import { CityMark } from '@/components/city-symbol';
import { useState } from 'react';
export default function Join() {
  const [busy, lock] = useState(false),
    [message, set] = useState('');
  async function send(action: string, form?: HTMLFormElement) {
    lock(true);
    set('');
    try {
      const token = location.hash.slice(1);
      if (!/^[a-f0-9]{64}$/.test(token)) throw Error('Άνοιξε τον πλήρη σύνδεσμο πρόσκλησης.');
      const response = await fetch('/api/city/team', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, token, ...(form ? Object.fromEntries(new FormData(form)) : {}) }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error);
      if (action === 'accept') location.replace('/home');
      else {
        form?.reset();
        set('Ο λογαριασμός δημιουργήθηκε. Συνδέσου και ενεργοποίησε το 2FA σε νέα καρτέλα.');
      }
    } catch (e) {
      set(e instanceof Error ? e.message : 'Δοκίμασε ξανά.');
    } finally {
      lock(false);
    }
  }
  return (
    <main className="city-auth-shell">
      <section className="city-auth-card">
        <p className="city-auth-brand"><CityMark/></p>
        <h1>Πρόσκληση στην ομάδα</h1>
        <details>
          <summary>1. Δημιουργία νέου λογαριασμού</summary>
          <form
            className="city-auth-form"
            onSubmit={(e) => {
              e.preventDefault();
              void send('register', e.currentTarget);
            }}
          >
            <label>
              Όνομα
              <input name="name" required maxLength={100} />
            </label>
            <label>
              Email πρόσκλησης
              <input type="email" name="email" required />
            </label>
            <label>
              Νέος κωδικός
              <input
                type="password"
                autoComplete="new-password"
                name="password"
                minLength={12}
                maxLength={128}
                required
              />
            </label>
            <button className="city-auth-primary" disabled={busy}>
              Δημιουργία λογαριασμού
            </button>
          </form>
        </details>
        <p>
          2. Αν έχεις λογαριασμό, πήγαινε στη{' '}
          <a href="/login" target="_blank" rel="noopener noreferrer">
            σύνδεση
          </a>{' '}
          και ενεργοποίησε το{' '}
          <a href="/security" target="_blank" rel="noopener noreferrer">
            2FA
          </a>
          . Έπειτα επέστρεψε εδώ.
        </p>
        <button className="city-auth-primary" disabled={busy} onClick={() => send('accept')}>
          3. Αποδοχή πρόσκλησης
        </button>
        <p role="status">{message}</p>
      </section>
    </main>
  );
}

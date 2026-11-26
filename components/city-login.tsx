"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";

export function CityLogin() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    setBusy(true);
    try {
      const result = await authClient.signIn.email({
        email: email.trim().toLowerCase(),
        password,
      });
      if (result.error) {
        setMessage("Δεν ήταν δυνατή η σύνδεση. Έλεγξε τα στοιχεία σου.");
        return;
      }
      // With TOTP already enabled, the client plugin sends us to /two-factor
      // and does NOT issue an authenticated session before verification.
      if (result.data && "twoFactorRedirect" in result.data && result.data.twoFactorRedirect) {
        window.location.assign("/two-factor");
        return;
      }
      window.location.assign("/security");
    } catch {
      setMessage("Η υπηρεσία σύνδεσης δεν είναι προσωρινά διαθέσιμη.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="city-auth-shell">
    <section className="city-auth-card">
      <p className="city-auth-brand">✳ ILUMA CITY</p>
      <p className="city-auth-kicker">Ασφαλής πρόσβαση · ILUMA Digital</p>
      <h1>Σύνδεση</h1>
      <p>Προσωπικός λογαριασμός και επαλήθευση δύο παραγόντων. Οι εγγραφές είναι κλειστές.</p>
      <form onSubmit={submit} className="city-auth-form">
        <label>Email
          <input autoComplete="username" type="email" required value={email} onChange={event => setEmail(event.target.value)} />
        </label>
        <label>Κωδικός
          <input autoComplete="current-password" type="password" required value={password} onChange={event => setPassword(event.target.value)} />
        </label>
        {message && <p role="alert" className="city-auth-error">{message}</p>}
        <button disabled={busy} type="submit" className="city-auth-primary">{busy ? "Σύνδεση…" : "Συνέχεια"}</button>
      </form>
      <Link href="/forgot-password" className="city-auth-text-link">Ξέχασες τον κωδικό σου;</Link>
      <p className="city-auth-note">Δεν χρησιμοποιείται Keycloak. Οι λογαριασμοί CITY είναι ανεξάρτητοι από το Finance.</p>
      <Link href="/" className="city-auth-text-link">Επιστροφή στο CITY</Link>
    </section>
  </main>;
}

"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";

export function CityForgotPassword() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [success, setSuccess] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setSuccess(false);
    try {
      const result = await authClient.requestPasswordReset({
        email: email.trim().toLowerCase(),
        redirectTo: window.location.origin + "/reset-password",
      });
      if (result.error) {
        setMessage("Η αποστολή δεν είναι διαθέσιμη. Επικοινώνησε με τον διαχειριστή CITY.");
      } else {
        setSuccess(true);
        setMessage("Αν ο λογαριασμός υπάρχει, θα λάβεις οδηγίες στο email σου.");
      }
    } catch {
      setMessage("Η αποστολή δεν είναι διαθέσιμη προσωρινά.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="city-auth-shell"><section className="city-auth-card">
    <p className="city-auth-brand">✳ ILUMA CITY</p>
    <h1>Επαναφορά κωδικού</h1>
    <p>Θα λάβεις έναν σύνδεσμο στον προσωπικό λογαριασμό email, εφόσον η υπηρεσία αποστολής έχει ενεργοποιηθεί.</p>
    <form className="city-auth-form" onSubmit={submit}>
      <label>Email<input type="email" autoComplete="email" required maxLength={254}
        value={email} onChange={e => setEmail(e.target.value)}/></label>
      {message && <p role="status" className={success ? "city-auth-note" : "city-auth-error"}>{message}</p>}
      <button className="city-auth-primary" type="submit" disabled={busy}>
        {busy ? "Αποστολή…" : "Αποστολή συνδέσμου"}
      </button>
    </form>
    <Link className="city-auth-text-link" href="/login">Επιστροφή στη σύνδεση</Link>
  </section></main>;
}

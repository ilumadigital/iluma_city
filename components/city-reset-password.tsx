"use client";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";

export function CityResetPassword() {
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oneTimeToken = params.get("token");
    setToken(oneTimeToken);
    // Keep the reset token out of the address bar, history and accidental referrers.
    if (oneTimeToken) window.history.replaceState({}, "", "/reset-password");
    if (params.get("error")) setMessage("Ο σύνδεσμος δεν είναι πλέον έγκυρος.");
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) {
      setMessage("Ο σύνδεσμος επαναφοράς δεν είναι έγκυρος.");
      return;
    }
    if (password.length < 12 || password !== confirm) {
      setMessage("Ο κωδικός πρέπει να έχει τουλάχιστον 12 χαρακτήρες και τα δύο πεδία να ταιριάζουν.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const result = await authClient.resetPassword({ token, newPassword: password });
      if (result.error) {
        setMessage("Η επαναφορά απέτυχε. Ίσως ο σύνδεσμος έληξε ή χρησιμοποιήθηκε.");
        return;
      }
      setDone(true);
      setPassword("");
      setConfirm("");
      window.history.replaceState({}, "", "/reset-password");
    } catch {
      setMessage("Η υπηρεσία επαναφοράς δεν είναι διαθέσιμη προσωρινά.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="city-auth-shell"><section className="city-auth-card">
    <p className="city-auth-brand">✳ ILUMA CITY</p>
    <h1>Νέος κωδικός</h1>
    <p>Ο κωδικός αλλάζει, αλλά το 2FA παραμένει ενεργό. Μετά την αλλαγή θα συνδεθείς ξανά.</p>
    {done ? <p role="status">Ο κωδικός άλλαξε. Προχώρησε στη σύνδεση και στον authenticator.</p> :
      <form className="city-auth-form" onSubmit={submit}>
        <label>Νέος κωδικός<input type="password" autoComplete="new-password" minLength={12}
          required value={password} onChange={e => setPassword(e.target.value)}/></label>
        <label>Επιβεβαίωση<input type="password" autoComplete="new-password" minLength={12}
          required value={confirm} onChange={e => setConfirm(e.target.value)}/></label>
        {message && <p role="alert" className="city-auth-error">{message}</p>}
        <button type="submit" className="city-auth-primary" disabled={busy || !token}>
          {busy ? "Ενημέρωση…" : "Αλλαγή κωδικού"}
        </button>
      </form>}
    <Link href="/login" className="city-auth-text-link">Σύνδεση στο CITY</Link>
  </section></main>;
}

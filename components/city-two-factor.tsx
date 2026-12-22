"use client";

import { CityMark } from "./city-symbol";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";

export function CityTwoFactor() {
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const result = useRecovery
        ? await authClient.twoFactor.verifyBackupCode({ code: code.trim(), trustDevice: false })
        : await authClient.twoFactor.verifyTotp({ code: code.trim(), trustDevice: false });
      if (result.error) {
        setMessage("Η επαλήθευση απέτυχε. Έλεγξε τον κωδικό.");
        return;
      }
      window.location.replace("/");
    } catch {
      setMessage("Δεν ήταν δυνατή η επαλήθευση.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="city-auth-shell">
    <section className="city-auth-card">
      <p className="city-auth-brand"><CityMark/></p>
      <h1>Επαλήθευση σύνδεσης</h1>
      <p>{useRecovery ? "Χρησιμοποίησε έναν αχρησιμοποίητο recovery code." : "Συμπλήρωσε τον εξαψήφιο κωδικό από το Authenticator."}</p>
      <form onSubmit={submit} className="city-auth-form">
        <label>{useRecovery ? "Recovery code" : "Κωδικός authenticator"}
          <input className={useRecovery ? "" : "city-passcode"} pattern={useRecovery ? undefined : "[0-9]{6}"} autoComplete={useRecovery ? "off" : "one-time-code"}
            inputMode={useRecovery ? "text" : "numeric"}
            maxLength={useRecovery ? 64 : 6}
            required value={code} onChange={event => setCode(event.target.value)} />
        </label>
        {message && <p role="alert" className="city-auth-error">{message}</p>}
        <button type="submit" disabled={busy} className="city-auth-primary">{busy ? "Επαλήθευση…" : "Επαλήθευση & είσοδος"}</button>
      </form>
      <button className="city-auth-link-button" type="button" onClick={() => { setUseRecovery(!useRecovery); setCode(""); setMessage(""); }}>
        {useRecovery ? "Χρήση authenticator" : "Χρήση recovery code"}
      </button>
      <Link href="/login" className="city-auth-text-link">Πίσω στη σύνδεση</Link>
    </section>
  </main>;
}

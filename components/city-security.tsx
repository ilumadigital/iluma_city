"use client";
import { CityMark } from '@/components/city-symbol';

import {disableCityPush} from './city-push-settings';
import Link from "next/link";
import { useState, type FormEvent } from "react";
import QRCode from "react-qr-code";
import { authClient } from "@/lib/auth-client";

export function CitySecurity() {
  const { data: session, isPending, error: sessionError } = authClient.useSession();
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [uri, setUri] = useState("");
  const [pendingCodes, setPendingCodes] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function begin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const result = await authClient.twoFactor.enable({ password, method: "totp", issuer: "ILUMA CITY" });
      setPassword("");
      if (result.error || !result.data || result.data.method !== "totp") {
        setMessage("Αποτυχία ενεργοποίησης. Έλεγξε τον κωδικό λογαριασμού.");
        return;
      }
      setUri(result.data.totpURI ?? "");
      setPendingCodes(result.data.backupCodes ?? []);
    } catch {
      setMessage("Δεν ήταν δυνατή η έναρξη 2FA.");
    } finally {
      setBusy(false);
    }
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const result = await authClient.twoFactor.verifyTotp({ code: otp.trim(), trustDevice: false });
      if (result.error) {
        setMessage("Μη έγκυρος κωδικός. Δοκίμασε ξανά.");
        return;
      }
      setConfirmed(true);
      setOtp("");
      setUri("");
    } catch {
      setMessage("Η ενεργοποίηση δεν ολοκληρώθηκε.");
    } finally {
      setBusy(false);
    }
  }

  if (isPending) return <main className="city-auth-shell"><p>Έλεγχος συνεδρίας…</p></main>;
  if (sessionError || !session?.user) return <main className="city-auth-shell"><section className="city-auth-card"><h1>Απαιτείται σύνδεση</h1><Link className="city-auth-primary" href="/login">Σύνδεση</Link></section></main>;
  const alreadyEnabled = "twoFactorEnabled" in session.user && session.user.twoFactorEnabled === true;

  return <main className="city-auth-shell"><section className="city-auth-card">
    <p className="city-auth-brand"><CityMark/></p>
    <h1>Ασφάλεια λογαριασμού</h1>
    <p>Κάθε λογαριασμός CITY χρειάζεται ενεργό 2FA πριν αποκτήσει πρόσβαση στο workspace.</p>
    {alreadyEnabled && !confirmed && <><p className="city-auth-success">✓ Το 2FA είναι ενεργό.</p><Link className="city-auth-primary" href="/">Μετάβαση στο CITY</Link></>}
    {!alreadyEnabled && !uri && !confirmed && <form onSubmit={begin} className="city-auth-form">
      <label>Επιβεβαίωσε τον κωδικό του λογαριασμού σου
        <input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} />
      </label>
      <button className="city-auth-primary" type="submit" disabled={busy}>{busy ? "Προετοιμασία…" : "Ενεργοποίηση authenticator"}</button>
    </form>}
    {uri && !confirmed && <div className="city-auth-enrollment">
      <p>Σάρωσε το QR με Google Authenticator, Microsoft Authenticator ή άλλο TOTP app.</p>
      <div className="city-auth-qr"><QRCode value={uri} size={176} /></div>
      <p className="city-auth-note">Το QR παράγεται αποκλειστικά στον browser. Μην το κοινοποιήσεις ή το αποθηκεύσεις ως screenshot.</p>
      <form onSubmit={confirm} className="city-auth-form">
        <label>Εξαψήφιος κωδικός επιβεβαίωσης
          <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" required value={otp} onChange={event => setOtp(event.target.value)} />
        </label>
        <button type="submit" className="city-auth-primary" disabled={busy}>{busy ? "Επαλήθευση…" : "Επιβεβαίωση & ενεργοποίηση 2FA"}</button>
      </form>
    </div>}
    {confirmed && <div>
      <p className="city-auth-success">✓ Ο authenticator ενεργοποιήθηκε.</p>
      <p><strong>Αποθήκευσε τους recovery codes εκτός CITY.</strong> Θα εμφανιστούν μόνο εδώ και πρέπει να φυλάσσονται ξεχωριστά από το κινητό σου.</p>
      <div className="city-auth-codes" aria-label="Recovery codes">{pendingCodes.map((code, index) => <code key={index}>{code}</code>)}</div>
      <button type="button" className="city-auth-link-button" onClick={() => {
        const payload = pendingCodes.join("\n");
        if (payload && navigator.clipboard) void navigator.clipboard.writeText(payload);
      }}>Αντιγραφή recovery codes</button>
      <Link className="city-auth-primary" href="/">Συνέχεια στο CITY</Link>
    </div>}
    {message && <p role="alert" className="city-auth-error">{message}</p>}
    <Link href="/login" className="city-auth-text-link" onClick={e=>{e.preventDefault();void disableCityPush().catch(()=>{}).then(()=>authClient.signOut()).then(()=>location.assign('/login'))}}>Αποσύνδεση</Link>
  </section></main>;
}

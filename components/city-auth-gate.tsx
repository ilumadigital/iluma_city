"use client";
import { CityMark } from '@/components/city-symbol';

import { useEffect, type ReactNode } from "react";
import Link from "next/link";
import { authClient } from "@/lib/auth-client";

function GateNotice({ title, body, href, action }: {
  title: string; body: string; href?: string; action?: string;
}) {
  return <main className="city-auth-shell">
    <section className="city-auth-card">
      <p className="city-auth-brand"><CityMark/></p>
      <h1>{title}</h1>
      <p>{body}</p>
      {href && <Link className="city-auth-primary" href={href}>{action}</Link>}
    </section>
  </main>;
}

export function LoginRedirect() {
  useEffect(() => { window.location.replace('/login'); }, []);
  return <GateNotice title="Έλεγχος ασφαλείας" body="Μετάβαση στη σύνδεση…" />;
}

export function CityAuthGate({ children }: { children: ReactNode }) {
  const { data, isPending, error } = authClient.useSession();
  if (isPending) return <GateNotice title="Έλεγχος σύνδεσης" body="Ελέγχουμε την ασφαλή συνεδρία σου." />;
  if (error) return <GateNotice title="Μη διαθέσιμη σύνδεση" body="Η σύνδεση αυθεντικοποίησης δεν είναι διαθέσιμη. Δεν εμφανίζονται δεδομένα CITY." href="/login" action="Επανάληψη" />;
  if (!data?.user) return <LoginRedirect />;
  const hasTotp = "twoFactorEnabled" in data.user && data.user.twoFactorEnabled === true;
  if (!hasTotp) return <GateNotice title="Απαιτείται 2FA" body="Για πρόσβαση στο CITY, ενεργοποίησε πρώτα τον authenticator σου." href="/security" action="Ενεργοποίηση 2FA" />;
  return <>{children}</>;
}

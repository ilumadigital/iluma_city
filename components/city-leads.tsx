"use client";

import { useEffect, useState, type FormEvent } from "react";

type Lead = {
  id: string;
  name: string;
  city: string;
  phone: string;
  source: string;
  status: string;
  version: number;
  created_at: string;
  updated_at: string;
};

const statuses = [
  { value: "new", label: "Νέο" },
  { value: "contacted", label: "Επικοινωνία" },
  { value: "qualified", label: "Ενδιαφέρεται" },
  { value: "won", label: "Κλείστηκε" },
  { value: "lost", label: "Δεν προχώρησε" }
];
const empty = { name: "", city: "", phone: "", source: "manual" };

export function CityLeads() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [form, setForm] = useState(empty);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function reload() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/city/leads", { cache: "no-store" });
      if (!response.ok) {
        setError(response.status === 403
          ? "Ο λογαριασμός δεν έχει ακόμη δικαίωμα στον οργανισμό CITY."
          : "Αδυναμία φόρτωσης των πραγματικών Leads.");
        return;
      }
      const data = (await response.json()) as { leads: Lead[] };
      setLeads(data.leads);
    } catch {
      setError("Δεν ήταν δυνατή η επικοινωνία με το CITY API.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void reload(); }, []);

  async function createLead(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !form.name.trim()) return;
    setSaving(true);
    setNotice("");
    setError("");
    try {
      const response = await fetch("/api/city/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form)
      });
      if (!response.ok) {
        setError("Το Lead δεν αποθηκεύτηκε. Έλεγξε τα πεδία και τα δικαιώματά σου.");
        return;
      }
      setForm(empty);
      setNotice("Το Lead αποθηκεύτηκε στην PostgreSQL.");
      await reload();
    } catch {
      setError("Αποτυχία αποθήκευσης Lead.");
    } finally {
      setSaving(false);
    }
  }

  async function changeStatus(lead: Lead, status: string) {
    if (saving || lead.status === status) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/city/leads", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: lead.id, version: lead.version, status })
      });
      if (!response.ok) {
        setError(response.status === 409
          ? "Το Lead άλλαξε από άλλη συνεδρία. Φόρτωσε ξανά τα δεδομένα."
          : "Η ενημέρωση δεν ολοκληρώθηκε.");
      } else {
        setNotice("Η κατάσταση αποθηκεύτηκε.");
      }
      await reload();
    } catch {
      setError("Δεν ήταν δυνατή η αλλαγή κατάστασης.");
    } finally {
      setSaving(false);
    }
  }

  return <div>
    <div className="metrics four">
      <div className="metric"><span className="eyebrow">LEADS ΣΤΗ ΛΙΣΤΑ</span><strong>{leads.length}</strong><small>Πραγματικές εγγραφές</small></div>
      <div className="metric"><span className="eyebrow">ΝΕΑ</span><strong>{leads.filter(x => x.status === "new").length}</strong></div>
      <div className="metric"><span className="eyebrow">ΕΝΔΙΑΦΕΡΟΝ</span><strong>{leads.filter(x => x.status === "qualified").length}</strong></div>
      <div className="metric"><span className="eyebrow">ΚΛΕΙΣΜΕΝΑ</span><strong>{leads.filter(x => x.status === "won").length}</strong></div>
    </div>
    <section className="panel">
      <header><h2>Νέο Lead</h2><p>Αποθηκεύεται μόνιμα στην ξεχωριστή CITY PostgreSQL.</p></header>
      <div className="panel-body">
        <form className="action-form" onSubmit={createLead}>
          <input aria-label="Όνομα επιχείρησης" placeholder="Όνομα επιχείρησης *" required
            maxLength={150} value={form.name}
            onChange={e => setForm({ ...form, name: e.target.value })} />
          <input aria-label="Πόλη" placeholder="Πόλη" maxLength={100}
            value={form.city} onChange={e => setForm({ ...form, city: e.target.value })} />
          <input aria-label="Τηλέφωνο" placeholder="Τηλέφωνο" maxLength={60}
            value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} />
          <select aria-label="Πηγή Lead" value={form.source}
            onChange={e => setForm({ ...form, source: e.target.value })}>
            <option value="manual">Χειροκίνητα</option>
            <option value="referral">Σύσταση</option>
            <option value="website">Website</option>
            <option value="csv">CSV</option>
          </select>
          <button className="button button-green" disabled={saving || !form.name.trim()} type="submit">
            {saving ? "Αποθήκευση…" : "+ Αποθήκευση Lead"}
          </button>
        </form>
        {error && <p role="alert" style={{ color: "#b32436", marginTop: 12 }}>{error}</p>}
        {notice && <p role="status" style={{ marginTop: 12 }}>{notice}</p>}
      </div>
    </section>
    <section className="panel" style={{ marginTop: 18 }}>
      <header><h2>Leads</h2><p>Μόνο εγγραφές του ILUMA CITY. Εμφανίζονται οι 100 πιο πρόσφατες.</p></header>
      <div className="panel-body">
        <button type="button" className="button button-outline" onClick={() => void reload()} disabled={loading || saving}>Ανανέωση</button>
        {loading ? <p className="empty">Φόρτωση πραγματικών δεδομένων…</p> :
          leads.length === 0 ? <p className="empty">Δεν υπάρχουν ακόμη Leads. Δημιούργησε το πρώτο παραπάνω.</p> :
          <div className="scroll-x"><table><thead><tr>
            <th>Επιχείρηση</th><th>Πόλη</th><th>Τηλέφωνο</th><th>Πηγή</th><th>Κατάσταση</th>
          </tr></thead><tbody>{leads.map(lead => <tr key={lead.id}>
            <td><b>{lead.name}</b></td><td>{lead.city || "—"}</td>
            <td>{lead.phone || "—"}</td><td>{lead.source}</td>
            <td><select aria-label={"Κατάσταση " + lead.name} disabled={saving}
              value={lead.status} onChange={e => void changeStatus(lead, e.target.value)}>
              {statuses.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select></td>
          </tr>)}</tbody></table></div>}
      </div>
    </section>
  </div>;
}

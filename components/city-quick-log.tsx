"use client";
import Link from "next/link";
import { useEffect, useState } from "react";

type Lead = { id: string; name: string };
type Activity = {
  id: string;
  lead_id: string;
  lead_name: string;
  outcome: string;
  note: string;
  occurred_at: string;
};
const kinds = [
  {value:"booked",label:"✓ Booked"},
  {value:"email_sent",label:"✉ SMS / Email"},
  {value:"no_answer",label:"× No answer"},
  {value:"follow_up",label:"↗ Follow up"},
] as const;
const label = (status:string)=>kinds.find(x=>x.value===status)?.label ?? status;

export function CityQuickLog() {
  const [leads,setLeads]=useState<Lead[]>([]);
  const [items,setItems]=useState<Activity[]>([]);
  const [leadId,setLeadId]=useState("");
  const [note,setNote]=useState("");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);

  async function reload() {
    setLoading(true);
    setError("");
    try {
      const [leadResponse,logResponse]=await Promise.all([
        fetch("/api/city/leads", {cache:"no-store"}),
        fetch("/api/city/quick-log", {cache:"no-store"})
      ]);
      if (!leadResponse.ok || !logResponse.ok) {
        setError("Δεν ήταν δυνατή η φόρτωση του Quick Log ή των Leads. Έλεγξε τα δικαιώματά σου.");
        return;
      }
      const leadData=(await leadResponse.json()) as {leads:Lead[]};
      const logData=(await logResponse.json()) as {activities:Activity[]};
      setLeads(leadData.leads);
      setItems(logData.activities);
      setLeadId(current=>leadData.leads.some(x=>x.id===current)?current:(leadData.leads[0]?.id??""));
    } catch {
      setError("Το CITY API δεν ήταν διαθέσιμο.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(()=>{void reload();},[]);

  async function record(outcome:string) {
    if (!leadId || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response=await fetch("/api/city/quick-log", {
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({leadId,outcome,note})
      });
      if (!response.ok) {
        setError("Δεν αποθηκεύτηκε η δραστηριότητα. Έλεγξε το Lead και τα δικαιώματά σου.");
        return;
      }
      setNote("");
      await reload();
      setNotice("Η δραστηριότητα αποθηκεύτηκε στην PostgreSQL.");
    } catch {
      setError("Αποτυχία αποθήκευσης.");
    } finally {
      setBusy(false);
    }
  }

  const today=new Date().toDateString();
  const todays=items.filter(x=>new Date(x.occurred_at).toDateString()===today);
  const times=(date:string)=>new Date(date).toLocaleString("el-GR",{
    dateStyle:"short",timeStyle:"short"
  });

  return <>
    <div className="metrics four">
      <div className="metric"><span className="eyebrow">LOGGED TODAY</span><strong>{todays.length}</strong><small>Πραγματικές εγγραφές</small></div>
      <div className="metric"><span className="eyebrow">BOOKED</span><strong>{todays.filter(x=>x.outcome==="booked").length}</strong></div>
      <div className="metric"><span className="eyebrow">SMS / EMAIL</span><strong>{todays.filter(x=>x.outcome==="email_sent").length}</strong></div>
      <div className="metric"><span className="eyebrow">NO ANSWER</span><strong>{todays.filter(x=>x.outcome==="no_answer").length}</strong></div>
    </div>
    <section className="panel">
      <header><h2>Quick Log → Leads</h2><p>Κάθε δραστηριότητα συνδέεται με πραγματικό Lead και αποθηκεύεται μόνιμα.</p></header>
      <div className="panel-body">
        {loading?<p className="empty">Φόρτωση Leads και δραστηριοτήτων…</p>:
        <div className="action-form" style={{marginBottom:10}}>
          <select aria-label="Επίλεξε Lead" value={leadId} onChange={e=>setLeadId(e.target.value)}
            disabled={busy || leads.length===0}>
            {leads.length===0?<option value="">Δεν υπάρχουν Leads</option>:
              leads.map(x=><option value={x.id} key={x.id}>{x.name}</option>)}
          </select>
          <input aria-label="Σημείωση" placeholder="Σημείωση (προαιρετική)" value={note}
            maxLength={2000} onChange={e=>setNote(e.target.value)}/>
          {kinds.map(k=><button className="button button-outline" key={k.value} type="button"
            disabled={busy || !leadId} onClick={()=>void record(k.value)}>{k.label}</button>)}
        </div>}
        {!leads.length && !loading?<p className="empty">Πρώτα δημιούργησε ένα <Link href="/leads"><u>Lead</u></Link>.</p>:null}
        {error && <p className="city-auth-error" role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
      </div>
    </section>
    <section className="panel">
      <header><h2>Recent activity</h2><p>Οι 100 πιο πρόσφατες καταχωρίσεις · πραγματικά δεδομένα.</p></header>
      <div className="panel-body">
        <button type="button" className="button button-outline" disabled={loading || busy}
          onClick={()=>void reload()}>Ανανέωση</button>
        {!loading && items.length===0?<p className="empty">Δεν έχουν καταχωριστεί ακόμη δραστηριότητες.</p>:null}
        {items.map(a=><div className="activity" key={a.id}>
          <div><b>{a.lead_name}</b>
            <small>{times(a.occurred_at)}{a.note?" · "+a.note:""}</small>
          </div>
          <span className="badge">{label(a.outcome)}</span>
        </div>)}
      </div>
    </section>
  </>;
}

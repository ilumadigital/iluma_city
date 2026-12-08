'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { FinancialOverview } from '@/lib/city-financial-overview';

const money=(cents:string,currency:string)=>new Intl.NumberFormat('el-GR',{style:'currency',currency}).format(Number(cents)/100);
const dateLabel=(date:string)=>date.split('-').reverse().join('/');
const kinds:Record<string,string>={issued:'Ενεργή απαίτηση',planned:'Προγραμματισμένη δόση',renewal:'Επόμενος κύκλος'};

export function CityFinanceOverview() {
  const [days,setDays]=useState(30);
  const [state,setState]=useState<{data?:FinancialOverview;error?:string;days:number}|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    void fetch('/api/city/financial/overview?days='+days,{cache:'no-store',signal:controller.signal})
      .then(async response=>{
        const json=await response.json();
        if (!response.ok) throw new Error(json.error);
        setState({data:json,days});
      })
      .catch(issue=>{if (!controller.signal.aborted) setState({error:issue.message,days});});
    return ()=>controller.abort();
  },[days]);
  const data=state?.days===days?state.data:null;
  return <section className="panel"><header><h2>Οικονομική επισκόπηση City</h2></header>
    <div className="panel-body city-financial">
      {state?.error&&<p role="status">{state.error}</p>}
      {!data&&!state?.error&&<p role="status">Ανάκτηση υπολοίπων…</p>}
      {data&&<>
        {data.totals.map(total=><div key={total.currency}><h3>{total.currency}</h3>
          <dl className="city-statement-totals">
            <div><dt>Εισπράξεις έργων και υπηρεσιών</dt><dd>{money(total.collected_cents,total.currency)}</dd></div>
            <div><dt>Ενεργό υπόλοιπο</dt><dd>{money(total.open_cents,total.currency)}</dd></div>
            <div><dt>Μελλοντικές δόσεις</dt><dd>{money(total.future_cents,total.currency)}</dd></div>
            <div><dt>Πιστωτικό υπόλοιπο</dt><dd>{money(total.credit_cents,total.currency)}</dd></div>
          </dl>
        </div>)}
        <div className="city-client-actions">
          <Link className="button button-outline" href="/projects">Έργα και συμφωνίες</Link>
          <Link className="button button-outline" href="/bank-transfers">Καταθετήρια σε έλεγχο ({data.pendingTransfers})</Link>
          <Link className="button button-outline" href="/invoices">Παραστατικά myDATA</Link>
        </div>
      </>}
      <h3>Αναμενόμενες εισπράξεις</h3>
      <label>Διάστημα <select value={days} onChange={event=>setDays(Number(event.target.value))}>
        <option value="7">7 ημέρες</option><option value="30">30 ημέρες</option><option value="90">90 ημέρες</option>
      </select></label>
      {data?.forecast.map(row=><dl className="city-statement-totals" key={row.currency}>
        <div><dt>Ενεργές απαιτήσεις {row.currency}</dt><dd>{money(row.active_cents,row.currency)}</dd></div>
        <div><dt>Προγραμματισμένες χρεώσεις {row.currency}</dt><dd>{money(row.planned_cents,row.currency)}</dd></div>
      </dl>)}
      {data&&data.upcoming.length===0&&<p>Δεν υπάρχουν προγραμματισμένες εισπράξεις σε αυτό το διάστημα.</p>}
      {data&&data.upcoming.length>0&&<div className="scroll-x"><table>
        <thead><tr><th>Πληρωμή έως</th><th>Πελάτης</th><th>Περιγραφή</th><th>Κατάσταση</th><th>Υπόλοιπο</th></tr></thead>
        <tbody>{data.upcoming.map(row=><tr key={row.id}><td>{dateLabel(row.due_on)}</td>
          <td><Link href={'/clients/'+row.client_id}>{row.client_name}</Link></td><td>{row.title}</td>
          <td>{kinds[row.kind]}</td><td>{money(row.balance_cents,row.currency)}</td>
        </tr>)}</tbody>
      </table></div>}
      {data?.more&&<p>Εμφανίζονται οι πρώτες 100 εγγραφές. Τα σύνολα αφορούν ολόκληρο το διάστημα.</p>}
    </div>
  </section>;
}

'use client';
import { CityDateInput } from './city-date-input';
import {useLiveVersion} from './city-live';

import { CityDashboard } from './city-dashboard';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { statementMoney } from '@/lib/city-client-statement';
import type { CalendarRange, FinancialOverview } from '@/lib/city-financial-overview';

const money=(cents:string,currency:string)=>statementMoney(BigInt(cents),currency);
const dateLabel=(date:string)=>date.split('-').reverse().join('/');
const kinds={
  issued:'Ενεργή απαίτηση',planned:'Προγραμματισμένη δόση',renewal:'Επόμενος κύκλος',
  domain_expiry:'Λήξη domain',hosting_expiry:'Λήξη hosting'
};

function CalendarEntries({data}:{data:FinancialOverview}) {
  return <>
    <p>{dateLabel(data.startsOn)} – {dateLabel(data.endsOn)}</p>
    {!data.upcoming.length&&<p>Δεν υπάρχουν προγραμματισμένες κινήσεις σε αυτό το διάστημα.</p>}
    {!!data.upcoming.length&&<div className="scroll-x"><table className="mobile-rows">
      <thead><tr><th>Ημερομηνία</th><th>Πελάτης</th><th>Περιγραφή</th><th>Είδος</th><th>Υπόλοιπο</th></tr></thead>
      <tbody>{data.upcoming.map(row=>{
        const profile='/clients/'+row.client_id;
        const serviceView=row.service_kind==='recurring'?'subscriptions':'renewals';
        return <tr key={row.kind+':'+row.id+':'+row.due_on}><td data-label="Ημερομηνία">{dateLabel(row.due_on)}</td>
          <td data-label="Πελάτης"><Link href={profile}>{row.client_name}</Link></td>
          <td data-label="Περιγραφή">{row.document_id?<a href={'/api/city/financial/documents/'+row.document_id}>{row.title}</a>:
            <Link href={profile+'?view='+(row.service_kind?serviceView:'projects')}>{row.title}</Link>}</td>
          <td data-label="Είδος">{kinds[row.kind]}</td><td data-label="Υπόλοιπο">{row.balance_cents===null?'—':money(row.balance_cents,row.currency)}</td>
        </tr>;
      })}</tbody>
    </table></div>}
    {data.more&&<p>Εμφανίζονται οι πρώτες 100 εγγραφές. Διάλεξε μικρότερο διάστημα για τις υπόλοιπες.</p>}
  </>;
}

function Summary({data}:{data:FinancialOverview}) {
  return <>
    <h3>Εισπράξεις έργων και υπηρεσιών</h3>
    {!data.collections.length&&<p>Δεν υπάρχουν καταχωρισμένες εισπράξεις.</p>}
    {data.collections.map(row=><dl className="city-statement-totals" key={row.currency}>
      <div><dt>Σήμερα</dt><dd>{money(row.today_cents,row.currency)}</dd></div>
      <div><dt>Τρέχων μήνας</dt><dd>{money(row.month_cents,row.currency)}</dd></div>
      <div><dt>Προηγούμενος μήνας</dt><dd>{money(row.previous_cents,row.currency)}</dd></div>
      <div><dt>Nexi αυτόν τον μήνα</dt><dd>{money(row.nexi_month_cents,row.currency)}</dd></div>
      <div><dt>Τραπεζικές μεταφορές αυτόν τον μήνα</dt><dd>{money(row.bank_month_cents,row.currency)}</dd></div>
      <div><dt>Λοιπές καταχωρίσεις αυτόν τον μήνα</dt><dd>{money(row.manual_month_cents,row.currency)}</dd></div>
      {row.unlinked_cents!==null&&<div><dt>Χωρίς αντιστοίχιση myDATA</dt><dd>{money(row.unlinked_cents,row.currency)}</dd></div>}
    </dl>)}
    {data.totals.map(total=><div key={total.currency}><h3>Υπόλοιπα {total.currency}</h3>
      <dl className="city-statement-totals">
        <div><dt>Ενεργό υπόλοιπο</dt><dd>{money(total.open_cents,total.currency)}</dd></div>
        <div><dt>Μελλοντικές δόσεις</dt><dd>{money(total.future_cents,total.currency)}</dd></div>
        <div><dt>Διαθέσιμο πιστωτικό</dt><dd>{money(total.credit_cents,total.currency)}</dd></div>
      </dl>
    </div>)}
    <div className="city-client-actions">
      <Link className="button button-outline" href="/projects">Έργα και συμφωνίες</Link>
      <Link className="button button-outline" href="/monthly">Ενεργές υπηρεσίες ({data.activeServices})</Link>
      <Link className="button button-outline" href="/renewals">Εξοφλημένες προς ανανέωση ({data.awaitingRenewals})</Link>
      <Link className="button button-outline" href="/bank-transfers">Καταθετήρια σε έλεγχο ({data.pendingTransfers})</Link>
      <Link className="button button-outline" href="/invoices">Παραστατικά myDATA</Link>
      <Link className="button button-outline" href="/leads">Νέα leads ({data.leadsToCall})</Link>
    </div>
  </>;
}

export function CityFinanceOverview({calendarOnly=false}:{calendarOnly?:boolean}) {
  const [days,setDays]=useState(30);
  const [range,setRange]=useState<CalendarRange>(calendarOnly?'month':'list');
  const [date,setDate]=useState('');
  const [state,setState]=useState<{data?:FinancialOverview;error?:string;query:string}|null>(null);
  const params=new URLSearchParams({days:String(days),range});
  if (date&&range!=='list') params.set('date',date);
  const query=params.toString();
  const liveRevision=useLiveVersion('leads payments receipts costs bank clients agreements subscriptions proposals mydata office');
  useEffect(()=>{
    const controller=new AbortController();
    void fetch('/api/city/financial/overview?'+query,{cache:'no-store',signal:controller.signal})
      .then(async response=>{
        const json=await response.json();
        if (!response.ok) throw new Error(json.error||'Η ανάκτηση απέτυχε.');
        if (!controller.signal.aborted) setState({data:json,query});
      })
      .catch(issue=>{if (!controller.signal.aborted) setState({error:issue.message,query});});
    return ()=>controller.abort();
  },[liveRevision,query]);
  const current=state?.query===query?state:null;
  const data=current?.data;

  return <>
    {data&&!calendarOnly&&<CityDashboard data={data}/>}
    <section className="panel"><header><h2>{calendarOnly?'Οικονομικό ημερολόγιο':'Πρόβλεψη εισπράξεων'}</h2></header>
    <div className="panel-body city-financial">
      {current?.error&&<p role="alert">{current.error}</p>}
      {!current&&<p role="status">Ανάκτηση υπολοίπων…</p>}
      
      {calendarOnly?<div className="city-financial-form">
        <label>Προβολή <select value={range} onChange={event=>setRange(event.target.value as CalendarRange)}>
          <option value="day">Ημέρα</option><option value="week">Εβδομάδα</option>
          <option value="month">Μήνας</option><option value="list">Επόμενες ημερομηνίες</option>
        </select></label>
        {range!=='list'&&<label>Ημερομηνία<CityDateInput value={date||data?.today||''} onValueChange={iso => setDate(iso)}/></label>}
      </div>:<h3>Αναμενόμενες εισπράξεις</h3>}
      {range==='list'&&<label>Διάστημα <select value={days} onChange={event=>setDays(Number(event.target.value))}>
        <option value="7">7 ημέρες</option><option value="30">30 ημέρες</option><option value="60">60 ημέρες</option>
        <option value="90">90 ημέρες</option><option value="365">12 μήνες</option>
      </select></label>}
      {!calendarOnly&&data?.forecast.map(row=><dl className="city-statement-totals" key={row.currency}>
        <div><dt>Ενεργές απαιτήσεις {row.currency}</dt><dd>{money(row.active_cents,row.currency)}</dd></div>
        <div><dt>Προγραμματισμένες δόσεις και εκτιμώμενοι κύκλοι</dt><dd>{money(row.planned_cents,row.currency)}</dd></div>
        <div><dt>Ληξιπρόθεσμα</dt><dd>{money(row.overdue_cents,row.currency)}</dd></div>
        <div><dt>Χωρίς ημερομηνία πληρωμής</dt><dd>{money(row.undated_cents,row.currency)}</dd></div>
      </dl>)}
      {data&&<CalendarEntries data={data}/>}
    </div>
  </section>
  {data&&!calendarOnly&&<details className="city-breakdown panel"><summary>Αναλυτικά υπόλοιπα και εισπράξεις</summary><div className="panel-body"><Summary data={data}/></div></details>}
  </>;
}

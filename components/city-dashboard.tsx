'use client';
import { cityDate } from '@/lib/city-dates';
import Link from 'next/link';
import {useState} from 'react';
import {CitySymbol,type SymbolName} from './city-symbol';
import {statementMoney} from '@/lib/city-client-statement';
import {collectionBars} from '@/lib/city-chart';
import type {FinancialOverview} from '@/lib/city-financial-overview';

const sources=['Καταθέσεις','Nexi','Λοιπές'];
const colors=['#526fe1','#57bfa9','#eaad5e'];
const ratio=(value:bigint,total:bigint)=>total?Number(value*BigInt(10000)/total)/100:0;
export function CityDashboard({data}:{data:FinancialOverview}){
 const currencies=Array.from(new Set([...data.totals,...data.collections,...data.forecast].map(r=>r.currency))).sort();
 const [chosen,setChosen]=useState('');
 const [month,setMonth]=useState(false);
 const currency=currencies.find(c=>c===chosen)||currencies[0]||'EUR';
 const totals=data.totals.find(t=>t.currency===currency);
 const current=data.collections.find(t=>t.currency===currency);
 const forecast=data.forecast.find(t=>t.currency===currency);
 const money=(value?:string|bigint)=>statementMoney(BigInt(value||0),currency);
 const parts=[current?.bank_month_cents,current?.nexi_month_cents,current?.manual_month_cents].map(p=>BigInt(p||0));
 const sum=parts.reduce((a,b)=>a+b);
 const first=ratio(parts[0],sum),second=ratio(parts[0]+parts[1],sum);
 const bars=collectionBars(data.daily,currency,data.today,month);
 const max=bars.reduce((m,b)=>b.total>m?b.total:m,BigInt(0));
 const metric=(name:string,value:string|undefined,detail:string,icon:SymbolName)=>
  <article className="city-kpi panel"><div><span>{name}</span><strong>{money(value)}</strong></div><i><CitySymbol name={icon} size={22}/></i><small>{detail}</small></article>;
 const next=data.upcoming.slice(0,4);
 return <div className="city-dash grid">
  {currencies.length>1&&<div className="city-switch flex flex-wrap" role="group" aria-label="Νόμισμα">{currencies.map(c=><button key={c} aria-pressed={currency===c} onClick={()=>setChosen(c)}>{c}</button>)}</div>}
  <div className="city-kpis grid gap-4">
   {metric('Ανοικτές απαιτήσεις',totals?.open_cents,'Ενεργό υπόλοιπο','wallet')}
   {metric('Εισπράξεις μήνα',current?.month_cents,'Σήμερα '+money(current?.today_cents),'circle-check')}
   {metric('Εκπρόθεσμα',forecast?.overdue_cents,'Έως '+cityDate(data.today),'clock')}
   {metric('Revenue',forecast?.undated_project_cents,'Δόσεις έργων χωρίς ημερομηνία','arrow-up-right')}
  </div>
  <div className="city-panels grid gap-4">
   <section className="panel city-trend">
    <div className="flex items-center justify-between flex-wrap gap-2"><h2>Πορεία εισπράξεων</h2>
    <div className="city-switch flex"><button aria-pressed={!month} onClick={()=>setMonth(false)}>7 ημέρες</button><button aria-pressed={month} onClick={()=>setMonth(true)}>Μήνας</button></div></div>
    <div className="city-key flex flex-wrap gap-3">{sources.map((s,i)=><span key={s}><i style={{background:colors[i]}}/>{s}</span>)}</div>
    {max===BigInt(0)?<p className="city-empty">Δεν υπάρχουν εισπράξεις στο διάστημα αυτό.</p>:<>
     <small>{cityDate(bars[0].start)} – {cityDate(bars[bars.length-1].end)}</small>
     <div className="city-plot">{bars.map(bar=>{
       const label=cityDate(bar.start)+(bar.start!==bar.end?' – '+cityDate(bar.end):'');
       return <div className="city-column" tabIndex={0} key={bar.start} aria-label={label+' · '+money(bar.total)}>
        {bar.values.map((v,i)=><i key={i} style={{height:ratio(v,max)+'%',background:colors[i]}}/>)}
        <small>{bar.start!==bar.end?bar.start.slice(8)+'–'+bar.end.slice(8):bar.start.slice(8)}</small>
        <div className="city-tip">{label}<b>{money(bar.total)}</b>{sources.map((name,i)=><span key={name}>{name} · {money(bar.values[i])}</span>)}</div>
       </div>
     })}</div>
     <small>Υψηλότερη στήλη · {money(max)}</small>
    </>}
   </section>
   <section className="panel"><h2>Τρόποι είσπραξης</h2>
    <div className="city-ring" style={{background:sum?'conic-gradient('+colors[0]+' '+first+'%, '+colors[1]+' '+first+'% '+second+'%, '+colors[2]+' '+second+'%)':'var(--soft)'}}>
     <div><small>Σύνολο μήνα</small><strong>{money(sum)}</strong></div>
    </div>
    {sources.map((s,i)=><div className="city-source flex items-center justify-between gap-2" key={s}><span><i style={{background:colors[i]}}/>{s}</span><b>{money(parts[i])}</b></div>)}
   </section>
  </div>
  <div className="city-panels grid gap-4">
   <section className="panel"><div className="flex items-center justify-between gap-3 flex-wrap"><h2>Επόμενες λήξεις</h2><Link href="/calendar">Ημερολόγιο →</Link></div>
    {!next.length&&<p>Δεν υπάρχουν επόμενες λήξεις για το επιλεγμένο διάστημα.</p>}
    {next.map(row=><Link className="city-due" key={row.kind+row.id+row.due_on} href={'/clients/'+row.client_id+'?view='+(row.service_kind?row.service_kind==='recurring'?'subscriptions':'renewals':'projects')}>
     <span className="avatar">{row.client_name.slice(0,2).toUpperCase()}</span><div className="min-w-0"><b>{row.client_name}</b><small>{row.title}</small></div>
     <time>{cityDate(row.due_on)}</time><b>{row.balance_cents===null?'Λήξη':statementMoney(BigInt(row.balance_cents),row.currency)}</b>
    </Link>)}
   </section>
   <section className="panel city-review"><h2>Έλεγχος καταθέσεων</h2>
    <div className="flex items-center gap-3"><strong>{data.pendingTransfers}</strong><span>σε αναμονή ελέγχου</span></div>
    <Link href="/renewals">Προς ανανέωση · {data.awaitingRenewals}</Link>
    <Link href="/leads">Leads για κλήση · {data.leadsToCall}</Link>
    <Link href="/bank-transfers" className="button button-green">Έλεγχος καταθετηρίων <CitySymbol name="arrow-right"/></Link>
   </section>
  </div>
 </div>
}

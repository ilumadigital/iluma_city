'use client';
import { CityDateInput } from './city-date-input';
import {AnnualClients} from './city-annual-clients';
import {useRef,useState,type FormEvent} from 'react';
import {statementMoney} from '@/lib/city-client-statement';
import type {costReport,MonthRow} from '@/lib/city-financial-reports';

type AnnualData=Awaited<ReturnType<typeof costReport>>&{months:MonthRow[]};
const monthName=(month:number)=>new Date(2024,month-1,1).toLocaleString('el-GR',{month:'long'});
const sum=(values:string[])=>values.reduce((s,n)=>s+BigInt(n),BigInt(0));
export function CityAnnual({data,year,reload}:{data:AnnualData;year:number;reload:()=>void}){
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Athens'}).format(new Date());
 const last=today.startsWith(String(year))?today:year+'-12-31';
 const [kind,setKind]=useState('expense');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const key=useRef('');
 const currencies=Array.from(new Set(['EUR',...data.months.map(r=>r.currency),...data.previous.map(r=>r.currency),...data.costs.map(r=>r.currency)]));
 async function submit(input:Record<string,unknown>,form?:HTMLFormElement){
   if(busy)return;
   setBusy(true);setError('');
   try{
    const res=await fetch('/api/city/financial/overview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
    if(!res.ok)throw Error((await res.json()).error);
    if(form){key.current='';form.reset()}
    reload();
   }catch(e){setError(e instanceof Error?e.message:'Αποτυχία καταχώρισης.')}finally{setBusy(false)}
 }
 function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();key.current||=crypto.randomUUID();
  void submit({...Object.fromEntries(new FormData(e.currentTarget)),kind,id:key.current},e.currentTarget);
 }
 return <div className="city-year">
  <p>Εισπράξεις CITY και παραστατικών μετά τους αντιλογισμούς, μείον καταχωρισμένα έξοδα. Στα ποσά περιλαμβάνονται ΦΠΑ και διαφημιστικοί προϋπολογισμοί. Καταχώρισε τις αντίστοιχες πληρωμές ως έξοδα μία φορά. Το ταμειακό αποτέλεσμα διαφέρει από το λογιστικό κέρδος.</p>
  <div className="city-client-actions no-print">
    <button className="button button-outline" onClick={()=>window.print()}>Εκτύπωση / PDF</button>
    <a className="button button-outline" href="/invoices">Παραστατικά myDATA</a>
  </div>
  <AnnualClients rows={data.ledger} until={last} reload={reload}/>
  <form className="no-print" onSubmit={save} onChange={()=>{key.current=''}}>
   <fieldset disabled={busy}><legend>Νέα καταχώριση</legend><div className="city-financial-form">
    <label>Τύπος<select value={kind} onChange={e=>setKind(e.target.value)}><option value="expense">Έξοδο</option><option value="target">Ετήσιος στόχος εισπράξεων</option></select></label>
    {kind==='expense'?<><label>Περιγραφή<input name="title" required maxLength={160} placeholder="π.χ. Φιλοξενία πελάτη"/></label>
    <label>Πληρωμή<CityDateInput name="date" min={year+'-01-01'} max={last} defaultValue={last} required/></label></>:<input type="hidden" name="date" value={year+'-01-01'}/>}
    <label>Ποσό<input name="amount" inputMode="decimal" required placeholder="0,00"/></label>
    <label>Νόμισμα<select name="currency"><option>EUR</option><option>GBP</option><option>USD</option></select></label>
   </div><button className="button button-green">Αποθήκευση</button></fieldset>
  </form>
  {error&&<p role="alert">{error}</p>}
  {currencies.map(currency=>{
   const money=(n:bigint)=>statementMoney(n,currency);
   const costs=data.costs.filter(r=>r.currency===currency&&r.kind==='expense');
   const target=data.costs.find(r=>r.currency===currency&&r.kind==='target');
   const rows=Array.from({length:12},(_,i)=>{
    const month=i+1;
    const find=(arr:MonthRow[])=>arr.find(r=>r.currency===currency&&r.month===month);
    const current=find(data.months);
    const income=BigInt(current?.collections??0);
    const expenses=sum(costs.filter(c=>Number(c.booked_on.slice(5,7))===month).map(c=>c.cents));
    return {month,income,expenses,previous:BigInt(find(data.previous)?.collections??0),credit:BigInt(current?.unallocated??0),count:current?.count??0};
   });
   const total=rows.reduce((s,r)=>s+r.income,BigInt(0)),expenses=sum(costs.map(r=>r.cents));
   return <article key={currency}>
    <h3>{year} · {currency}</h3>
    <dl className="city-statement-totals">
     <div><dt>Εισπράξεις</dt><dd>{money(total)}</dd></div><div><dt>Έξοδα</dt><dd>{money(expenses)}</dd></div>
     <div><dt>Ταμειακό αποτέλεσμα</dt><dd>{money(total-expenses)}</dd></div>
     {target&&<div><dt>Ετήσιος στόχος</dt><dd>{money(BigInt(target.cents))} · {String(total*BigInt(100)/BigInt(target.cents))}%</dd></div>}
    </dl>
    <div className="scroll-x"><table className="mobile-rows"><thead><tr>{['Μήνας','Πλήθος','Εισπράξεις','Εισπράξεις '+(year-1),'Έξοδα','Διαφορά εσόδων και εξόδων','Διαθέσιμο πιστωτικό'].map(h=><th key={h}>{h}</th>)}</tr></thead>
    <tbody>{rows.map(r=><tr key={r.month}><td data-label="Μήνας">{monthName(r.month)}</td><td data-label="Πλήθος">{r.count}</td>
     <td data-label="Εισπράξεις">{money(r.income)}</td><td data-label="Πέρσι">{money(r.previous)}</td>
     <td data-label="Έξοδα">{money(r.expenses)}</td><td data-label="Διαφορά"><strong>{money(r.income-r.expenses)}</strong></td>
     <td data-label="Πιστωτικό">{money(r.credit)}</td></tr>)}</tbody></table></div>
   </article>;
  })}
  {data.services.length>0&&<><h3>Ετήσιος πίνακας ανά υπηρεσία</h3>
   <p>Οι στήλες δείχνουν εισπράξεις ανά μήνα χρέωσης, ακόμη και αν η πληρωμή έγινε αργότερα. Το περιθώριο υπολογίζεται από τη χρέωση προ ΦΠΑ μείον το δηλωμένο εσωτερικό κόστος κάθε κύκλου. Κενό κόστος δεν θεωρείται μηδενικό.</p>
   <div className="scroll-x"><table><thead><tr><th>Πελάτης και υπηρεσία</th>
    {Array.from({length:12},(_,i)=><th key={i}>{i+1}</th>)}<th>Κόστος</th><th>Περιθώριο</th></tr></thead><tbody>
    {Array.from(new Set(data.services.map(s=>s.service_id))).map(id=>{
     const entries=data.services.filter(s=>s.service_id===id);
     const first=entries[0],cost=first.cost===null?null:sum(entries.map(r=>r.cost!));
     const money=(amount:bigint|null)=>statementMoney(amount,first.currency);
     return <tr key={id}><td data-label="Πελάτης και υπηρεσία">{first.name} · {first.title}</td>
      {Array.from({length:12},(_,i)=>{const month=entries.filter(s=>s.month===i+1);return <td key={i} data-label={monthName(i+1)}>{month.length?money(sum(month.map(r=>r.paid))):'—'}</td>})}
      <td data-label="Κόστος">{money(cost)}</td><td data-label="Περιθώριο">{money(cost===null?null:sum(entries.map(r=>r.net))-cost)}</td></tr>
    })}</tbody></table></div>
   <h3>Χρεώσεις συνδρομών και ανανεώσεων</h3>
   <div className="scroll-x"><table><thead><tr><th>Πελάτης</th><th>Υπηρεσία</th><th>Μήνας χρέωσης</th><th>Ποσό</th><th>Εισπράχθηκε</th><th>Ανανέωση</th></tr></thead>
   <tbody>{data.services.map((s,i)=><tr key={i}><td data-label="Πελάτης">{s.name}</td><td data-label="Υπηρεσία">{s.title}</td><td data-label="Μήνας χρέωσης">{monthName(s.month)}</td><td data-label="Ποσό">{statementMoney(BigInt(s.due),s.currency)}</td><td data-label="Εισπράχθηκε">{statementMoney(BigInt(s.paid),s.currency)}</td><td data-label="Ανανέωση">{s.kind==='recurring'?'—':s.renewed?'Ολοκληρώθηκε':'Εκκρεμεί'}</td></tr>)}</tbody></table></div></>}
  {data.costs.length>0&&<><h3>Ανάλυση εξόδων και στόχων</h3>
   {data.costs.map(c=><p key={c.id}>{c.booked_on.split('-').reverse().join('/')} · {c.title} · {statementMoney(BigInt(c.cents),c.currency)}{' '}
   <button className="button button-outline no-print" disabled={busy} onClick={()=>{if(window.confirm('Ακύρωση καταχώρισης «'+c.title+'»;'))void submit({kind:'void',id:c.id})}}>Ακύρωση</button></p>)}</>}
 </div>
}

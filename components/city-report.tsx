'use client';
import {useLiveVersion} from './city-live';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {CityAnnual} from './city-annual';
import type {costReport,Report} from '@/lib/city-financial-reports';
import {statementMoney} from '@/lib/city-client-statement';

export function CityReport({mode}:{mode:'remaining'|'year'}){
 const annual=mode==='year';
 const now=Number(new Intl.DateTimeFormat('en',{year:'numeric',timeZone:'Europe/Athens'}).format(new Date()));
 const [year,setYear]=useState(now);
 const [revision,refresh]=useState(0);
 const [offset,setOffset]=useState(0);
 const [held,setHeld]=useState(false),[busy,setBusy]=useState(false),[notice,message]=useState('');
 async function change(row:Report['balances'][number]){
  if(busy)return;
  const reason=row.hold?'':window.prompt('Αιτιολογία εξαίρεσης από την πρόβλεψη. Ο σύνδεσμος θα ανακληθεί και οι εκκρεμείς υπενθυμίσεις θα ακυρωθούν.');
  if(!row.hold&&!reason?.trim())return;
  if(row.hold&&!confirm('Επαναφορά της οφειλής; Για νέο σύνδεσμο επίλεξε Επανέκδοση από τη συμφωνία.'))return;
  setBusy(true);
  try{
   const r=await fetch('/api/city/financial/overview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:row.hold?'restore':'hold',id:row.id,hold:row.hold,version:row.version,balance:row.remaining,reason})});
   if(!r.ok)throw Error((await r.json()).error);
   message(row.hold?'Η οφειλή επανήλθε. Ο παλιός σύνδεσμος παραμένει ανενεργός.':'Η οφειλή μεταφέρθηκε στα επισφαλή.');
   refresh(n=>n+1);
  }catch(e){message(e instanceof Error?e.message:'Η ενέργεια απέτυχε.')}finally{setBusy(false)}
 }
 const [overdue,setOverdue]=useState(false);
 const [response,setResponse]=useState<{key:string;data?:Report&Awaited<ReturnType<typeof costReport>>;error?:string}>();
 const key=new URLSearchParams({report:mode,held:held?'1':'0',revision:String(revision),year:String(year),offset:String(offset),overdue:overdue?'1':'0'}).toString();
 const liveRevision=useLiveVersion('payments receipts costs clients agreements subscriptions mydata office');
  useEffect(()=>{
  const controller=new AbortController();
  void fetch('/api/city/financial/overview?'+key,{cache:'no-store',signal:controller.signal}).then(async res=>{
   const body=await res.json();
   if(!res.ok)throw Error(body.error||'Η αναφορά δεν είναι διαθέσιμη.');
   if(!controller.signal.aborted)setResponse({key,data:body});
  }).catch(issue=>{if(!controller.signal.aborted)setResponse({key,error:issue.message})});
  return ()=>controller.abort();
 },[liveRevision,key]);
 const result=response?.key===key?response:undefined;
 const data=result?.data;
 return <section className="panel"><div className="panel-body city-financial">
  {annual?<><div className="city-client-actions"><button className="button button-outline" disabled={year<=1900} onClick={()=>setYear(year-1)}>← {year-1}</button>
   <h2>Εισπράξεις {year}</h2><button className="button button-outline" disabled={year>=now} onClick={()=>setYear(year+1)}>{year+1} →</button></div>
   </>:<><label><input type="checkbox" checked={held} onChange={e=>{setHeld(e.target.checked);setOffset(0);setOverdue(false)}}/> Επισφαλείς οφειλές</label>
   <p>Οι επισφαλείς οφειλές εξαιρούνται από την πρόβλεψη. Παραμένουν στην καρτέλα χωρίς αλλαγή σε εισπράξεις ή myDATA.</p>
   {notice&&<p role="status">{notice}</p>}<label><input type="checkbox" checked={overdue} onChange={e=>{setOverdue(e.target.checked);setOffset(0)}}/> Μόνο ληξιπρόθεσμα αιτήματα</label></>}
  {!result&&<p role="status">Ανάκτηση αναφοράς…</p>}{result?.error&&<p role="alert">{result.error}</p>}
  {data&&annual&&<CityAnnual key={key} data={data} year={year} reload={()=>refresh(n=>n+1)}/>}
  {data&&!annual&&<>
   {!data.balances.length?<p>Δεν υπάρχουν ανοικτά αιτήματα σε αυτή τη σελίδα.</p>:<div className="scroll-x">
    <table className="mobile-rows"><thead><tr><th>Πελάτης</th><th>Αίτημα</th><th>Λήξη</th><th>Υπόλοιπο</th><th>Διαχείριση</th></tr></thead>
     <tbody>{data.balances.map(row=><tr key={row.id}><td data-label="Πελάτης"><Link href={'/clients/'+row.client_id+'?view=projects'}>{row.client_name}</Link></td>
      <td data-label="Αίτημα">{row.title}<small>{row.label} {row.kind==='recurring'?'· Συνδρομή':row.kind||''}</small></td>
      <td data-label="Λήξη">{row.due_on?.split('-').reverse().join('/')||'Χωρίς ημερομηνία'}{row.overdue&&<small className="badge badge-red">Εκπρόθεσμο</small>}</td>
      <td data-label="Υπόλοιπο"><b>{statementMoney(BigInt(row.remaining),row.currency)}</b></td><td data-label="Διαχείριση">{row.reason&&<small>{row.reason}</small>}<button disabled={busy} className="button button-outline" onClick={()=>change(row)}>{row.hold?'Επαναφορά':'Στα επισφαλή'}</button></td></tr>)}</tbody>
    </table></div>}
   <div className="city-client-actions">{offset>0&&<button className="button button-outline" onClick={()=>setOffset(offset-40)}>Προηγούμενα</button>}
    {data.more&&<button className="button button-outline" onClick={()=>setOffset(offset+40)}>Επόμενα</button>}</div>
  </>}
 </div></section>
}

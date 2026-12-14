'use client';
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
 const [overdue,setOverdue]=useState(false);
 const [response,setResponse]=useState<{key:string;data?:Report&Awaited<ReturnType<typeof costReport>>;error?:string}>();
 const key=new URLSearchParams({report:mode,revision:String(revision),year:String(year),offset:String(offset),overdue:overdue?'1':'0'}).toString();
 useEffect(()=>{
  const controller=new AbortController();
  void fetch('/api/city/financial/overview?'+key,{cache:'no-store',signal:controller.signal}).then(async res=>{
   const body=await res.json();
   if(!res.ok)throw Error(body.error||'Η αναφορά δεν είναι διαθέσιμη.');
   if(!controller.signal.aborted)setResponse({key,data:body});
  }).catch(issue=>{if(!controller.signal.aborted)setResponse({key,error:issue.message})});
  return ()=>controller.abort();
 },[key]);
 const result=response?.key===key?response:undefined;
 const data=result?.data;
 return <section className="panel"><div className="panel-body city-financial">
  {annual?<><div className="city-client-actions"><button className="button button-outline" disabled={year<=1900} onClick={()=>setYear(year-1)}>← {year-1}</button>
   <h2>Εισπράξεις {year}</h2><button className="button button-outline" disabled={year>=now} onClick={()=>setYear(year+1)}>{year+1} →</button></div>
   </>:<label><input type="checkbox" checked={overdue} onChange={e=>{setOverdue(e.target.checked);setOffset(0)}}/> Μόνο ληξιπρόθεσμα αιτήματα</label>}
  {!result&&<p role="status">Ανάκτηση αναφοράς…</p>}{result?.error&&<p role="alert">{result.error}</p>}
  {data&&annual&&<CityAnnual key={key} data={data} year={year} reload={()=>refresh(n=>n+1)}/>}
  {data&&!annual&&<>
   {!data.balances.length?<p>Δεν υπάρχουν ανοικτά αιτήματα σε αυτή τη σελίδα.</p>:<div className="scroll-x">
    <table className="mobile-rows"><thead><tr><th>Πελάτης</th><th>Αίτημα</th><th>Λήξη</th><th>Υπόλοιπο</th></tr></thead>
     <tbody>{data.balances.map(row=><tr key={row.id}><td data-label="Πελάτης"><Link href={'/clients/'+row.client_id+'?view=projects'}>{row.client_name}</Link></td>
      <td data-label="Αίτημα">{row.title}<small>{row.label} {row.kind==='recurring'?'· Συνδρομή':row.kind||''}</small></td>
      <td data-label="Λήξη">{row.due_on?.split('-').reverse().join('/')||'Χωρίς ημερομηνία'}{row.overdue&&<small className="badge badge-red">Εκπρόθεσμο</small>}</td>
      <td data-label="Υπόλοιπο"><b>{statementMoney(BigInt(row.remaining),row.currency)}</b></td></tr>)}</tbody>
    </table></div>}
   <div className="city-client-actions">{offset>0&&<button className="button button-outline" onClick={()=>setOffset(offset-40)}>Προηγούμενα</button>}
    {data.more&&<button className="button button-outline" onClick={()=>setOffset(offset+40)}>Επόμενα</button>}</div>
  </>}
 </div></section>
}

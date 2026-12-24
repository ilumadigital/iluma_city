'use client';
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {CityEditor} from './city-editor';
import {heading,contacts,columns,summaryLabels,figures,future,movementCells,receiptCells,directHeading,directColumns,bankLine,dateLabel,money,type StatementView} from '@/lib/city-statement-view';

import type {ClientInvoiceFiles} from '@/lib/city-client-statement';

const api='/api/city/financial/customer-documents?';
export type InvoiceFile={filename:string;version:string};
export function InvoiceMarks({marks,files}:{marks?:string[];files?:ClientInvoiceFiles}){
 if(!marks?.length)return <>—</>;
 return <span className="cd-marks">{marks.map(mark=>{
   const file=files?.[mark];
   return file?<a key={mark} download title={file.filename}
     href={api+new URLSearchParams({mark,day:file.day,revision:file.version})}>{mark} · PDF</a>
     :<span key={mark}>{mark}</span>;
 })}</span>;
}
async function request(url:string,options:RequestInit={}){
 const response=await fetch(url,{cache:'no-store',...options});
 const result=await response.json().catch(()=>null);
 if(!response.ok||!result)throw new Error(result?.error||'Η ενέργεια δεν ολοκληρώθηκε. Έλεγξε τη σύνδεσή σου.');
 return result;
}
const problem=(e:unknown)=>e instanceof Error?e.message:'Η ενέργεια απέτυχε.';

function Delivery({url,revision,email,clientId,items,onBusy,onSuccess}:{
 url:string;revision:string;email:string;clientId?:string|null;items:string[];
 onBusy:(value:boolean)=>void;onSuccess:(address:string)=>void;
}){
 const [address,setAddress]=useState(email);
 const [remember,choose]=useState<boolean>();
 const [state,setState]=useState<'ready'|'busy'|'sent'>('ready');
 const [error,setError]=useState('');
 const key=useRef('');
 const ask=!!clientId&&!email;
 if(state==='sent')return <p role="status" className="cd-sent">Το email στάλθηκε στο {address}.</p>;
 return <form className="cd-delivery" onSubmit={async e=>{
   e.preventDefault();
   if(state==='busy'||(ask&&remember===undefined))return;
   setState('busy');onBusy(true);setError('');key.current||=crypto.randomUUID();
   try{
     await request(url,{method:'POST',headers:{'Content-Type':'application/json'},
       body:JSON.stringify({id:key.current,revision,email:address,clientId,remember})});
     setState('sent');onSuccess(remember?address.trim():'');
   }catch(e){setError(problem(e));setState('ready')}finally{onBusy(false)}
 }}>
   <label>Email παραλήπτη<input type="email" autoComplete="off" maxLength={254} required value={address}
     disabled={state==='busy'} placeholder="email@example.gr" onChange={e=>{setAddress(e.target.value);key.current=''}}/></label>
   {ask?<fieldset disabled={state==='busy'}><legend>Να περάσω το email στην καρτέλα πελάτη;</legend>
    {[true,false].map(flag=><label key={String(flag)}><input type="radio" name="remember" required checked={remember===flag}
     onChange={()=>{choose(flag);key.current=''}}/>{flag?'Ναι':'Όχι'}</label>)}</fieldset>:
    <small>Η διεύθυνση ισχύει μόνο για αυτή την αποστολή.</small>}
   <div className="cd-files"><strong>Συνημμένα</strong>{items.map(name=><span key={name}>{name}</span>)}</div>
   {error&&<p role="alert">{error}</p>}
   <button className="button button-green" disabled={state==='busy'||!address.trim()||(ask&&remember===undefined)}>
     {state==='busy'?'Αποστολή…':'Αποστολή email'}</button>
 </form>;
}

export function InvoiceActions({mark,day,file,client,onFile,onEmail}:{
 mark:string;day:string;file?:InvoiceFile;client?:{name:string;id:string;email?:string|null};
 onFile:(pdf:InvoiceFile)=>void;onEmail:(address:string)=>void;
}){
 const [active,open]=useState<'upload'|'send'>();
 const [error,fail]=useState('');
 const [busy,lock]=useState(false);
 const url=api+new URLSearchParams({mark,day});
 const href=url+(file?'&revision='+file.version:'');
 return <>
   <div className="cd-invoice-actions">
    {file&&<a href={href} download>{file.filename}</a>}
    <button className="button button-outline" onClick={()=>{fail('');open('upload')}}>{file?'Αντικατάσταση PDF':'Ανέβασμα PDF'}</button>
    {file&&<button className="button button-green" onClick={()=>{fail('');open('send')}}>Email</button>}
   </div>
   {active&&createPortal(<CityEditor title={active==='upload'?'PDF τιμολογίου':'Το Τιμολόγιό σας'} busy={busy} error={error} dismiss={()=>open(undefined)}>
     <p className="cd-context">{client?.name??'Χωρίς αντιστοίχιση πελάτη'} · ΜΑΡΚ {mark}</p>
     {active==='upload'?<form onSubmit={async e=>{
       e.preventDefault();const body=new FormData(e.currentTarget);fail('');lock(true);
       try{const result=await request(href+'&action=upload',{method:'POST',body});onFile(result);open(undefined)}
       catch(e){fail(problem(e))}finally{lock(false)}
     }}>
       {file&&<span>Θα αντικατασταθεί το αρχείο «{file.filename}».</span>}
       <label>Επιλογή PDF<input type="file" name="pdf" required accept=".pdf,application/pdf" disabled={busy}/></label>
       <small>Έως 4 MB και 10 σελίδες. Το αρχείο θα σταλεί με το αρχικό του όνομα μόνο όταν επιλέξεις αποστολή.</small>
       <button className="button button-green" disabled={busy}>{busy?'Έλεγχος…':file?'Αντικατάσταση':'Αποθήκευση PDF'}</button>
     </form>:file&&<>
       <p>Συνημμένα θα βρείτε το τιμολόγιό σας για τις υπηρεσίες μας.</p>
       <Delivery url={url} revision={file.version} email={client?.email||''} clientId={client?.id??null}
         items={[file.filename]} onBusy={lock} onSuccess={onEmail}/>
     </>}
   </CityEditor>,document.querySelector('.city-ui')??document.body)}
 </>;
}

function Sheet({view:v}:{view:StatementView}){
 return <article className="cd-paper" aria-label="Προεπισκόπηση καρτέλας">
   <div className="cd-head"><img src="/iluma-agency.png" alt="ILUMA Digital Agency" width="104"/>
     <div><strong>{heading}</strong><time>{dateLabel(v.today)}</time></div></div>
   <div className="cd-people">{[v.issuer,v.customer].map((p,i)=><div key={i}>
    <span>{i?'Πελάτης':'Εταιρεία έκδοσης'}</span><strong>{p.name}</strong>
    {contacts(p).map((line,j)=><span key={j}>{line}</span>)}</div>)}</div>
   {v.groups.map(({totals:t,rows,banks})=><section key={t.currency}>
    <h3>Σύνοψη · {t.currency}</h3>
    <div className="cd-summary">{figures(t).map((x,i)=><div key={i}>{summaryLabels[i]}<strong>{money(x,t.currency)}</strong></div>)}</div>
    <p>{future(t)}</p>
    <h3>Κινήσεις</h3>
    <div className="cd-moves" role="table" aria-label="Κινήσεις">
     <div role="row">{columns.map(c=><strong role="columnheader" key={c}>{c}</strong>)}</div>
     {rows.map((r,i)=><div role="row" key={i}>{movementCells(r).map((x,j)=>
       <span key={j} role="cell" data-title={columns[j]}>{x}</span>)}</div>)}
    </div>
    {!rows.length&&<p>Δεν υπάρχουν κινήσεις.</p>}
    {!!banks.length&&<h3>Τραπεζικοί λογαριασμοί · {t.currency}</h3>}
    {banks.map((b,i)=><p key={i}>{bankLine(b)}</p>)}
   </section>)}
   {!!v.direct.length&&<section>
     <h3>{directHeading}</h3>
     <div className="cd-moves cd-direct" role="table" aria-label={directHeading}>
       <div role="row">{directColumns.map(c=><strong role="columnheader" key={c}>{c}</strong>)}</div>
       {v.direct.map((r,i)=><div role="row" key={i}>{receiptCells(r).map((x,j)=>
         <span key={j} role="cell" data-title={directColumns[j]}>{x}</span>)}</div>)}
     </div>
   </section>}
 </article>;
}
export function StatementButton({id}:{id:string}){
 const [show,open]=useState(false),[busy,lock]=useState(false),[error,fail]=useState('');
 const [data,set]=useState<{view:StatementView;revision:string}>();
 const url=api+'client='+encodeURIComponent(id);
 useEffect(()=>{
   if(!show)return;
   const ctrl=new AbortController();
   request(url,{signal:ctrl.signal}).then(d=>{if(!ctrl.signal.aborted)set(d)}).catch(e=>{if(!ctrl.signal.aborted)fail(problem(e))});
   return ()=>ctrl.abort();
 },[show,url]);
 return <>
  <button className="button button-green" onClick={()=>{set(undefined);fail('');open(true)}}>Καρτέλα πελάτη</button>
  {show&&<CityEditor title="Καρτέλα πελάτη" busy={busy} error={error} dismiss={()=>open(false)}>
   {!data&&!error&&<p role="status">Προετοιμασία καρτέλας…</p>}
   {data&&<div className="cd-layout">
     <aside><h3>Λήψη καρτέλας</h3>
       <div className="cd-downloads">{['pdf','xlsx'].map(f=><a key={f} className="button button-outline" download
         href={url+'&revision='+data.revision+'&format='+f}>{f==='pdf'?'PDF':'Excel'}</a>)}</div>
       <h3>Αποστολή στον πελάτη</h3>
       <p>Καρτέλα Πελάτη: {data.view.customer.name} - ILUMA Digital Agency</p>
       <Delivery url={url} revision={data.revision} email={data.view.customer.email} items={['Καρτέλα · PDF','Καρτέλα · Excel']} onBusy={lock} onSuccess={()=>{}}/>
     </aside>
     <Sheet view={data.view}/>
   </div>}
  </CityEditor>}
 </>;
}

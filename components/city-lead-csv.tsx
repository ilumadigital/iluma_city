'use client';
import {useState} from 'react';
import {leadRows} from '@/lib/city-lead-import';
export function LeadCsv({reload}:{reload:()=>Promise<void>}){
 const [csv,set]=useState(''),[notice,message]=useState(''),[busy,lock]=useState(false);
 async function submit(){
  lock(true);
  try{
   const r=await fetch('/api/city/leads/import',{method:'POST',headers:{'Content-Type':'text/csv'},body:csv});
   if(!r.ok)throw Error();
   const data=await r.json();message('Προστέθηκαν '+data.added+' · Παραλείφθηκαν '+data.skipped);set('');await reload();
  }catch{message('Η εισαγωγή δεν επιβεβαιώθηκε. Ανανέωσε τη λίστα.')}finally{lock(false)}
 }
 return <details><summary>Εισαγωγή CSV</summary>
 <p>Έως 100 εγγραφές UTF-8 με ελληνικό ερωτηματικό ως διαχωριστικό. Ίδια επωνυμία, πόλη και τηλέφωνο παραλείπονται.</p>
 <a download="leads.csv" href={'data:text/csv;charset=utf-8,'+encodeURIComponent('\uFEFFΕπιχείρηση;Πόλη;Τηλέφωνο;Πηγή\r\n')}>Υπόδειγμα CSV</a>
 <input aria-label="Αρχείο leads" type="file" accept=".csv" disabled={busy} onChange={async e=>{
  const file=e.target.files?.[0];set('');message('');if(!file)return;
  lock(true);
  try{if(file.size>200000)throw Error('Όριο 200 KB.');const text=await file.text();const rows=leadRows(text);message('Έτοιμες εγγραφές '+rows.length+' · '+rows.slice(0,3).map(r=>r.name).join(', '));set(text)}
  catch(e){message(e instanceof Error?e.message:'Μη έγκυρο αρχείο.')}finally{lock(false)}
 }}/>
 <p role="status">{notice}</p>{csv&&<button className="button button-outline" disabled={busy} onClick={submit}>Εισαγωγή</button>}</details>
}

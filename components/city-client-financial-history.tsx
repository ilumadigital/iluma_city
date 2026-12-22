'use client';
import {useLiveVersion} from './city-live';

import { useEffect, useState } from 'react';
import type { ClientCommunications, ClientDocuments } from '@/lib/city-financial-history';
import { statementMoney } from '@/lib/city-client-statement';

const labels={sent:'Απεστάλη',failed:'Απέτυχε',suppressed:'Παραλείφθηκε'};
const timestamp=new Intl.DateTimeFormat('el-GR',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Athens'});
const docType=(kind:string)=>kind==='proforma'?'Προτιμολόγιο':'Απόδειξη είσπραξης';
const docLink=(id:string)=>'/api/city/financial/documents/'+id;

export function CityClientFinancialHistory({id,view}:{id:string;view:'documents'|'communications'}) {
  const [offset,setOffset]=useState(0);
  const [page,setPage]=useState<ClientCommunications|ClientDocuments|null>(null);
  const [error,setError]=useState('');
  const liveRevision=useLiveVersion('documents');
  useEffect(()=>{
    const controller=new AbortController();
    setError('');
    void fetch('/api/city/clients/'+encodeURIComponent(id)+'/financial-history?view='+view+'&offset='+offset,{
      cache:'no-store',signal:controller.signal
    }).then(async response=>{
      const result=await response.json();
      if (!response.ok) throw new Error(result.error||'Η ανάκτηση απέτυχε.');
      if (!controller.signal.aborted) setPage(result);
    }).catch(issue=>{if (!controller.signal.aborted) setError(issue.message);});
    return ()=>controller.abort();
  },[liveRevision,id,offset,view]);

  const deliveries=page&&'deliveries' in page?page.deliveries:null;
  const documents=page&&'documents' in page?page.documents:null;
  return <section>
    <h3>{view==='documents'?'Προτιμολόγια και αποδείξεις City':'Οικονομικές επικοινωνίες'}</h3>
    {error&&<p role="alert">{error}</p>}
    {!page&&!error&&<p role="status">Ανάκτηση ιστορικού…</p>}
    {deliveries?.length===0&&<p>Δεν υπάρχουν καταχωρισμένες οικονομικές επικοινωνίες.</p>}
    {documents?.length===0&&<p>Δεν έχουν εκδοθεί έγγραφα City για τον πελάτη.</p>}
    {!!documents?.length&&<div className="scroll-x"><table>
      <thead><tr><th>Έγγραφο</th><th>Τύπος</th><th>Έκδοση</th><th>Ποσό</th></tr></thead>
      <tbody>{documents.map(row=><tr key={row.id}>
        <td data-label="Έγγραφο"><a href={docLink(row.id)}>{row.number} · PDF</a></td><td data-label="Τύπος">{docType(row.kind)}</td>
        <td data-label="Έκδοση">{timestamp.format(new Date(row.issued_at))}</td>
        <td data-label="Ποσό">{statementMoney(BigInt(row.amount_cents),row.currency)}</td>
      </tr>)}</tbody>
    </table></div>}
    {!!deliveries?.length&&<div className="scroll-x"><table>
      <thead><tr><th>Έγγραφο</th><th>Είδος email</th><th>Προγραμματισμένος παραλήπτης</th><th>Κατάσταση</th><th>Χρόνος</th></tr></thead>
      <tbody>{deliveries.map(row=><tr key={row.id}>
        <td data-label="Έγγραφο"><a href={docLink(row.document_id)}>{row.number}</a></td>
        <td data-label="Είδος email">{row.schedule_key!=='initial'?'Υπενθύμιση':docType(row.kind)}</td>
        <td data-label="Προγραμματισμένος παραλήπτης">{row.recipient}</td>
        <td data-label="Κατάσταση">{row.finished_as?labels[row.finished_as]:row.attempts?'Σε επανάληψη':'Σε αναμονή'}{row.test&&<small>Δοκιμαστική αποστολή</small>}</td>
        <td data-label="Χρόνος">{row.sent_at?timestamp.format(new Date(row.sent_at)):row.finished_as?'—':timestamp.format(new Date(row.next_attempt_at))}</td>
      </tr>)}</tbody>
    </table></div>}
    {(offset>0||page?.more)&&<div className="city-client-actions">
      <button type="button" className="button button-outline" disabled={!page||offset===0} onClick={()=>setOffset(value=>Math.max(0,value-20))}>Νεότερες</button>
      <button type="button" className="button button-outline" disabled={!page?.more} onClick={()=>setOffset(value=>value+20)}>Παλαιότερες</button>
    </div>}
  </section>;
}

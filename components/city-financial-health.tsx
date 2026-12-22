'use client';
import {useLiveVersion} from './city-live';

import { useEffect, useState } from 'react';
import type { FinancialMailHealth,MailActivity } from '@/lib/city-financial-history';

type Health={
  bankUpload?:boolean;
  scanner?:'responding'|'unset'|'invalid'|'disabled'|'unavailable';
  admin:boolean;control:{paused:boolean;version:string;last_tick:string|null};
  queue:FinancialMailHealth;activity:MailActivity;cycles:number;installments:number;
  delivery:'live'|'test'|'mailpit'|'off';
  worker:'configured'|'paused'|'unconfigured';
};
const scannerLabels={responding:'Απαντά στο PING',unset:'Χωρίς ρύθμιση',invalid:'Μη έγκυρη ρύθμιση',disabled:'Υποβολές ανενεργές',unavailable:'Δεν απαντά'};
const states={scheduled:'Προγραμματισμένο',ready:'Έτοιμο',processing:'Σε εξέλιξη',failed:'Αποτυχία',sent:'Εστάλη',suppressed:'Παραλείφθηκε'};
const reasons:Record<string,string>={
  collection_hold:'Επισφαλής οφειλή',request_closed:'Κλειστό αίτημα',service_cancelled:'Ακυρωμένη υπηρεσία',superseded:'Νεότερη ειδοποίηση',
  old_cycle:'Παλαιός κύκλος',link_inactive:'Ανενεργός σύνδεσμος',delivery_paused:'Παύση αποστολής',
  portal_unconfigured:'Δεν έχει ρυθμιστεί η πύλη',payment_reversed:'Αντιλογισμός',retry_window_closed:'Έληξε το διάστημα επανάληψης',
  delivery_context_changed:'Άλλαξαν τα στοιχεία αποστολής',delivery_error:'Σφάλμα αποστολής'
};
const deliveryLabels={live:'Παραγωγική',test:'Δοκιμαστική',mailpit:'Mailpit',off:'Ανενεργή'};
const workerLabels={configured:'Ρυθμισμένος',paused:'Σε παύση',unconfigured:'Χωρίς ρύθμιση'};
const timestamp=new Intl.DateTimeFormat('el-GR',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Athens'});
const date=(value:string|null)=>value?timestamp.format(new Date(value)):'—';

export function CityFinancialHealth() {
  const [data,setData]=useState<Health|null>(null);
  const [error,setError]=useState('');
  const [offset,setOffset]=useState(0);
  const [failed,setFailed]=useState(false);
  const [busy,setBusy]=useState(false);
  async function change(action:string,id?:string,attempts?:number){
    if(!data||busy||!window.confirm(action==='pause'?'Παύση από την επόμενη εκτέλεση; Η τρέχουσα εργασία μπορεί να ολοκληρωθεί.':action==='resume'?'Συνέχιση με τις εκκρεμείς χρεώσεις και αποστολές;':'Επιβεβαίωσες στον πάροχο ότι το email δεν στάλθηκε; Θα επανέλθει στην ουρά.'))return;
    setBusy(true);setError('');
    try{
      const response=await fetch('/api/city/settings/financial-health',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,id,attempts,version:data.control.version})});
      if(!response.ok)throw Error((await response.json()).error);
      setRefresh(n=>n+1);
    }catch{setError('Η αλλαγή δεν επιβεβαιώθηκε. Ανανέωσε το ιστορικό.')}finally{setBusy(false)}
  }
  const [refresh,setRefresh]=useState(0);
  const liveRevision=useLiveVersion('settings documents');
  useEffect(()=>{
    const controller=new AbortController();
    setError('');
    void fetch('/api/city/settings/financial-health?offset='+offset+'&failed='+(failed?'1':'0'),{cache:'no-store',signal:controller.signal})
      .then(async response=>{
        const body=await response.json();
        if (!response.ok) throw new Error(body.error||'Η ανάκτηση απέτυχε.');
        if (!controller.signal.aborted) setData(body);
      }).catch(issue=>{if (!controller.signal.aborted) setError(issue.message);});
    return ()=>controller.abort();
  },[liveRevision,refresh,offset,failed]);

  return <section>
    <h3>Κατάσταση οικονομικών αυτοματισμών</h3>
    {error&&<p role="alert">{error}</p>}
    {!data&&!error&&<p role="status">Ανάκτηση κατάστασης…</p>}
    {data&&<dl className="city-statement-totals">
      {data.scanner&&<div><dt>Υποβολή καταθετηρίου</dt><dd>{data.bankUpload?'Ενεργή':'Ανενεργή'}</dd></div>}
      {data.scanner&&<div><dt>ClamAV</dt><dd>{scannerLabels[data.scanner]}</dd></div>}
      <div><dt>Λειτουργία email</dt><dd>{deliveryLabels[data.delivery]}</dd></div>
      <div><dt>Ρύθμιση worker</dt><dd>{workerLabels[data.worker]}</dd></div>
      <div><dt>Έτοιμα προς αποστολή</dt><dd>{data.queue.ready}</dd></div>
      <div><dt>Προγραμματισμένα</dt><dd>{data.queue.scheduled}</dd></div>
      <div><dt>Υπό επεξεργασία</dt><dd>{data.queue.processing}</dd></div>
      <div><dt>Οριστικές αποτυχίες</dt><dd>{data.queue.failed}</dd></div>
      <div><dt>Τελευταία αποστολή</dt><dd>{date(data.queue.last_sent_at)}</dd></div>
      <div><dt>Τελευταία δοκιμαστική αποστολή</dt><dd>{date(data.queue.last_test_at)}</dd></div>
    </dl>}
    <button type="button" className="button button-outline" disabled={!data&&!error} onClick={()=>setRefresh(value=>value+1)}>Ανανέωση</button>
    {data?.bankUpload&&data.scanner==='unset'&&<p role="status">Οι υποβολές PDF ελέγχονται ως προς τη μορφή και το μέγεθος χωρίς σάρωση από ClamAV.</p>}
    {data?.scanner==='unavailable'&&<p role="status">Ο σαρωτής δεν απαντά. Μέχρι να επανέλθει, τα νέα PDF δεν μπορούν να περάσουν τον έλεγχο.</p>}
    {data&&<>
      <p>Τελευταία κλήση worker · {date(data.control.last_tick)} · {data.control.paused?'Σε παύση από CITY':'Χωρίς παύση από CITY'}</p>
      {data.admin&&<button disabled={busy} className="button button-outline" onClick={()=>change(data.control.paused?'resume':'pause')}>{data.control.paused?'Συνέχιση':'Παύση'} αυτοματισμών CITY</button>}
      <p>Αφορά νέες εκτελέσεις του worker, μαζί με τον περιοδικό έλεγχο Nexi. Η παύση του server παραμένει ανεξάρτητη.</p>
      <h4>Προεπισκόπηση επόμενης εκτέλεσης</h4>
      <p>Με τα τρέχοντα δεδομένα προκύπτουν {data.cycles} κύκλοι χρέωσης και {data.installments} παλαιές δόσεις που χρειάζονται χειροκίνητη ενεργοποίηση.
        Η προεπισκόπηση διαβάζει έως 20 κύκλους και 30 δόσεις, ακόμη και σε παύση. Δεν εκδίδει έγγραφα και δεν στέλνει email.</p>
      <h4>Ιστορικό και ουρά email</h4>
      <label><input type="checkbox" checked={failed} onChange={event=>{setFailed(event.target.checked);setOffset(0)}}/> Μόνο οριστικές αποτυχίες</label>
      <p>Νεότερες καταχωρίσεις πρώτα · ώρα Αθήνας</p>
      {!data.activity.items.length&&<p role="status">Δεν βρέθηκαν εγγραφές.</p>}
      <ol style={{padding:0,listStyle:'none'}}>
        {data.activity.items.map(item=><li key={item.id} style={{padding:'12px 0',borderTop:'1px solid #8794ab40',overflowWrap:'anywhere'}}>
          <strong>{item.number}</strong> · {item.reminder?'Υπενθύμιση':item.kind==='proforma'?'Αίτημα πληρωμής':'Απόδειξη'}
          {item.test?' · Δοκιμή':''} · <strong>{states[item.state]}</strong>
          {item.reason&&' · '+reasons[item.reason]}
          <div>Καταχώριση {date(item.created_at)} · Προσπάθειες {item.attempts}
            {item.at&&item.state!=='processing'&&(item.state==='sent'?' · Αποστολή ':' · Προγραμματισμός ')+date(item.at)}
          </div>
          {item.history.length>0&&<details><summary>Ιστορικό προσπαθειών</summary>
            {item.history.map((entry,i)=><div key={i}>{date(entry.at)} · {entry.attempt||'—'} · {({start:'Έναρξη',retry:'Χειροκίνητη επανάληψη',sent:'Εστάλη',waiting:'Αναμονή επανάληψης',failed:'Αποτυχία'} as Record<string,string>)[entry.event]}</div>)}</details>}
          {data.admin&&item.retryable&&<button className="button button-outline" disabled={busy} onClick={()=>change('retry',item.id,item.attempts)}>Επανάληψη μετά από έλεγχο</button>}
        </li>)}
      </ol>
      {(offset>0||data.activity.more)&&<div className="city-client-actions">
        <button type="button" className="button button-outline" disabled={!offset} onClick={()=>setOffset(offset-20)}>Προηγούμενα</button>
        <span aria-live="polite">Σελίδα {offset/20+1}</span>
        <button type="button" className="button button-outline" disabled={!data.activity.more} onClick={()=>setOffset(offset+20)}>Επόμενα</button>
      </div>}
    </>}
  </section>;
}

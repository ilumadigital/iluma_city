'use client';

import { useEffect, useState } from 'react';
import type { FinancialMailHealth,MailActivity } from '@/lib/city-financial-history';

type Health={
  queue:FinancialMailHealth;activity:MailActivity;cycles:number;installments:number;
  delivery:'live'|'test'|'mailpit'|'off';
  worker:'configured'|'paused'|'unconfigured';
};
const states={scheduled:'Προγραμματισμένο',ready:'Έτοιμο',processing:'Σε εξέλιξη',failed:'Αποτυχία',sent:'Εστάλη',suppressed:'Παραλείφθηκε'};
const reasons:Record<string,string>={
  request_closed:'Κλειστό αίτημα',service_cancelled:'Ακυρωμένη υπηρεσία',superseded:'Νεότερη ειδοποίηση',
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
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setError('');setData(null);
    void fetch('/api/city/settings/financial-health?offset='+offset+'&failed='+(failed?'1':'0'),{cache:'no-store',signal:controller.signal})
      .then(async response=>{
        const body=await response.json();
        if (!response.ok) throw new Error(body.error||'Η ανάκτηση απέτυχε.');
        if (!controller.signal.aborted) setData(body);
      }).catch(issue=>{if (!controller.signal.aborted) setError(issue.message);});
    return ()=>controller.abort();
  },[refresh,offset,failed]);

  return <section>
    <h3>Κατάσταση οικονομικών αυτοματισμών</h3>
    {error&&<p role="alert">{error}</p>}
    {!data&&!error&&<p role="status">Ανάκτηση κατάστασης…</p>}
    {data&&<dl className="city-statement-totals">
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
    {data&&<>
      <h4>Προεπισκόπηση επόμενης εκτέλεσης</h4>
      <p>Με τα τρέχοντα δεδομένα προκύπτουν {data.cycles} κύκλοι χρέωσης και {data.installments} δόσεις για ενεργοποίηση.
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

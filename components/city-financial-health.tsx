'use client';

import { useEffect, useState } from 'react';
import type { FinancialMailHealth } from '@/lib/city-financial-history';

type Health={
  queue:FinancialMailHealth;
  delivery:'live'|'test'|'mailpit'|'off';
  worker:'configured'|'paused'|'unconfigured';
};
const deliveryLabels={live:'Παραγωγική',test:'Δοκιμαστική',mailpit:'Mailpit',off:'Ανενεργή'};
const workerLabels={configured:'Ρυθμισμένος',paused:'Σε παύση',unconfigured:'Χωρίς ρύθμιση'};
const timestamp=new Intl.DateTimeFormat('el-GR',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Athens'});
const date=(value:string|null)=>value?timestamp.format(new Date(value)):'—';

export function CityFinancialHealth() {
  const [data,setData]=useState<Health|null>(null);
  const [error,setError]=useState('');
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setError('');setData(null);
    void fetch('/api/city/settings/financial-health',{cache:'no-store',signal:controller.signal})
      .then(async response=>{
        const body=await response.json();
        if (!response.ok) throw new Error(body.error||'Η ανάκτηση απέτυχε.');
        if (!controller.signal.aborted) setData(body);
      }).catch(issue=>{if (!controller.signal.aborted) setError(issue.message);});
    return ()=>controller.abort();
  },[refresh]);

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
  </section>;
}

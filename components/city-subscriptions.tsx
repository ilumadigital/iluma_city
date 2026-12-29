'use client';
import { CityDateInput } from './city-date-input';
import {DeleteRecord} from './city-delete-record';
import {useLiveVersion} from './city-live';

import {campaignParts} from '@/lib/city-recurring-fields';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CustomerPicker, type Customer } from './city-financial';
import type { FinancialCurrency } from '@/lib/city-financial-fields';
import { decimal, initialPrice, priceTotals } from '@/lib/city-agreement-pricing';
import { Pricing, money } from './city-agreement-pricing';

type Subscription = {
  description:string;reminder_days:number[];
  id:string;client_id:string;client_name:string;title:string;kind:'domain'|'hosting'|'recurring';
  category:string;provider:string;domain:string;state:'active'|'paused'|'cancelled';expires_on:string|null;next_due_on:string;
  currency:FinancialCurrency;total_cents:string;cost_cents:string|null;billing_months:number;version:number;
  last_due_on:string|null;last_paid_cents:string|null;last_renewed_at:string|null;last_document_id:string|null;
};
type SubscriptionPage={schedule:string;reminderTime:string;subscriptions:Subscription[];more:boolean};
const path='/api/city/financial/subscriptions';
const dateLabel=(date:string|null)=>date?.split('-').reverse().join('/')||'—';
const localDate=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Athens'}).format(new Date());
const outline='button button-outline';

function awaitingRenewal(value:Subscription) {
  return value.state==='active'&&value.kind!=='recurring'&&!value.last_renewed_at&&value.last_due_on===value.next_due_on
    && BigInt(value.last_paid_cents??'0')>=BigInt(value.total_cents);
}

function statusLabel(s:Subscription) {
  if (s.state==='paused') return 'Σε παύση';
  if (s.state==='cancelled') return 'Ακυρωμένη';
  if (awaitingRenewal(s)) return 'Εξοφλημένη · αναμένει ανανέωση';
  if (s.kind!=='recurring'&&s.expires_on&&s.expires_on<localDate()) return 'Έληξε';
  if (s.last_renewed_at) return 'Ανανεώθηκε';
  if (s.kind==='recurring'&&s.expires_on&&s.expires_on<localDate()&&
      BigInt(s.last_paid_cents??'0')>=BigInt(s.total_cents)) return 'Ολοκληρώθηκε';
  if (!s.last_due_on) return 'Προγραμματισμένη';
  if (BigInt(s.last_paid_cents??'0')>=BigInt(s.total_cents)) return 'Εξοφλήθηκε';
  return BigInt(s.last_paid_cents??'0')>BigInt(0)?'Μερική εξόφληση':'Αναμένει πληρωμή';
}

export function CitySubscriptions({mode,client}:{mode:'monthly'|'renewals';client?:Customer}) {
  const [campaign,setCampaign]=useState(false);
  const [filter,chooseFilter]=useState('all');
  const [offset,setOffset] = useState(0);
  const [page,setPage] = useState<SubscriptionPage|null>(null);
  const [refresh,setRefresh] = useState(0);
  const [create,setCreate] = useState(false);
  const [price,setPrice] = useState(()=>initialPrice(null));
  const [selected,setSelected] = useState<Customer|null>(null);
  const [renew,setRenew] = useState<Subscription|null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const retry=useRef<string|null>(null);
  const liveRevision=useLiveVersion('subscriptions payments agreements clients');
  useEffect(()=>{
    const controller=new AbortController();
    const params=new URLSearchParams({mode,filter,offset:String(offset)});
    if (client) params.set('client',client.id);
    setError('');
    void fetch(path+'?'+params,{cache:'no-store',signal:controller.signal})
      .then(async response=>{
        const result=await response.json();
        if (!response.ok) throw new Error(result.error||'Η ανάκτηση απέτυχε.');
        if(!controller.signal.aborted)setPage(result);
      })
      .catch(issue=>{if (!controller.signal.aborted) setError(issue.message);});
    return ()=>controller.abort();
  },[liveRevision,mode,filter,offset,refresh,client?.id]);

  async function save(values:Record<string,unknown>,message:string) {
    if (busy) return false;
    setError('');setNotice('');setBusy(true);
    try {
      const response=await fetch(path,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(values)});
      if (!response.ok) throw new Error((await response.json()).error||'Η ενέργεια δεν ολοκληρώθηκε.');
      setNotice(message);setRefresh(value=>value+1);
      return true;
    } catch (issue) {
      setError(issue instanceof Error?issue.message:'Η ενέργεια δεν ολοκληρώθηκε.');
      return false;
    } finally {setBusy(false);}
  }

  let totals:ReturnType<typeof priceTotals>|null=null;
  let pricingError='';
  if (price.amount) {
    try {
      totals=priceTotals(price);
    } catch (issue) {
      pricingError=issue instanceof Error?issue.message:'Έλεγξε το ποσό και το ποσοστό ΦΠΑ.';
    }
  }

  async function add(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const customer=client??selected;
    if (!customer||!totals) return;
    const values=Object.fromEntries(new FormData(event.currentTarget));
    if (values.recipientEmail===customer.email) values.recipientEmail='';
    retry.current??=crypto.randomUUID();
    if (await save({...values,action:'create',id:retry.current,clientId:customer.id,
      amount:decimal(price.amount),vatRate:price.rate,vatIncluded:price.included,currency:price.currency,
      pausePending:values.pausePending==='on'},'Η υπηρεσία καταχωρίστηκε.')) {
      retry.current=null;setCreate(false);setSelected(null);setOffset(0);
    }
  }

  async function renewService(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!renew) return;
    const values=Object.fromEntries(new FormData(event.currentTarget));
    if (await save({...values,action:'renew',id:renew.id,version:renew.version},'Η ημερομηνία ανανέωσης καταχωρίστηκε.')) setRenew(null);
  }

  return <section className="panel"><header><h2>{mode==='renewals'?'Domains και hosting':'Επαναλαμβανόμενες υπηρεσίες'}</h2></header>
    <div className="panel-body city-financial">
      {error&&<p role="alert">{error}</p>}
      {notice&&<p role="status">{notice}</p>}
      <div className="city-client-actions"><label>Προβολή <select value={filter} onChange={e=>{chooseFilter(e.target.value);setOffset(0)}}>
      <option value="all">Όλες</option><option value="soon">Λήξη σε 30 ημέρες</option><option value="late">Έχουν λήξει</option>
      <option value="paused">Σε παύση</option><option value="lost">Ακυρωμένες / Χαμένες</option>
      {mode==='renewals'&&<option value="renewed">Ανανεωμένες</option>}</select></label>
      <Link href="/year" className={outline}>Ετήσια ανάλυση</Link></div>
      {page&&<div><button type="button" className="button button-green" onClick={()=>{setCreate(value=>!value);setRenew(null);setCampaign(false);setPrice(initialPrice(null));}}>
        {create?'Κλείσιμο':'Νέα υπηρεσία'}</button></div>}
      {create&&<form onSubmit={add}>
        <h3>Στοιχεία υπηρεσίας</h3>
        {client?<p>{client.name}</p>:<CustomerPicker chosen={selected} onChoose={value=>{setSelected(value);retry.current=null;}}/>}
        <fieldset disabled={busy}><legend>Υπηρεσία</legend>
          <div className="city-financial-form">
            <label>Τίτλος<input name="title" maxLength={125} required/></label>
            {mode==='renewals'?<label>Τύπος<select name="kind"><option value="domain">Domain</option><option value="hosting">Hosting</option></select></label>
              :<input type="hidden" name="kind" value="recurring"/>}
            <label>Κατηγορία<input name="category" maxLength={100} placeholder={mode==='renewals'?'VPS, Email Hosting':'Support, Marketing, SEO'}/></label>
            <label>Πάροχος<input name="provider" maxLength={120}/></label>
            <label>Domain<input name="domain" maxLength={253}/></label>
            <label>Έναρξη<CityDateInput required name="startsOn" defaultValue={localDate()}/></label>
            <label>Λήξη υπηρεσίας<CityDateInput name="expiresOn" required={mode==='renewals'}/></label>
            <label>Email υπηρεσίας<input name="recipientEmail" type="email" maxLength={254} key={selected?.id} defaultValue={(client??selected)?.email??''}/></label>
            <label>Περιγραφή<textarea name="description" rows={2} maxLength={2000}/></label>
            <label>Εσωτερικές σημειώσεις<textarea name="notes" rows={2} maxLength={1000}/></label>
          </div>
        </fieldset>
        {mode==='monthly'&&<fieldset disabled={busy}><legend>Διαφημιστική καμπάνια</legend>
          <label><input type="checkbox" name="campaign" checked={campaign} onChange={e=>setCampaign(e.target.checked)}/> Ανάλυση χρέωσης ανά περίοδο</label>
          {campaign&&<><p>Δώσε τα ποσά προ ΦΠΑ. Το σύνολο με τον ΦΠΑ πρέπει να συμφωνεί με τη χρέωση του κύκλου. Η ανάλυση εμφανίζεται στον πελάτη και επαναλαμβάνεται κάθε κύκλο. Για εφάπαξ χρεώσεις χρησιμοποίησε ξεχωριστή συμφωνία.</p>
            <div className="city-financial-form">{campaignParts.map(([key,label])=><label key={key}>{label}<input name={key} inputMode="decimal" defaultValue="0"/></label>)}</div></>}
        </fieldset>}
        <fieldset disabled={busy}><legend>Κύκλος χρέωσης</legend>
          <div className="city-financial-form">
            <label>Επόμενη πληρωμή<CityDateInput name="nextDueOn" min={localDate()} required/></label>
            <label>Διάστημα σε μήνες<input name="months" type="number" defaultValue={mode==='renewals'?12:1} min={1} max={36} required/></label>
            <label>Σταθερή ημέρα μήνα (προαιρετικό)<input name="billingDay" type="number" min={1} max={31}/></label>
            <label>Εσωτερικό κόστος<input name="cost" inputMode="decimal"/></label>
            <label>Ημέρες πριν την πληρωμή · {page?.reminderTime} Αθήνας<input name="reminders" maxLength={39} defaultValue={page?.schedule||(mode==='renewals'?'30,15,7,3,1,0':'10,5,3,0')}/></label>
            <label className="city-financial-check"><input name="pausePending" type="checkbox"/> Παύση email όσο ελέγχεται καταθετήριο</label>
          </div>
          <div className="deal-form" style={{marginTop:16}}>
            <Pricing service price={price} setPrice={setPrice} totals={totals} error={pricingError}/>
          </div>
        </fieldset>
        <button type="submit" className="button button-green" disabled={!(client??selected)||!totals||busy}>Καταχώριση υπηρεσίας</button>
      </form>}
      {renew&&<form onSubmit={renewService}>
        <h3>Επιβεβαίωση ανανέωσης {renew.title}</h3>
        <fieldset disabled={busy}><legend>Ημερομηνίες μετά την πραγματική ανανέωση</legend>
          <div className="city-financial-form">
            <label>Νέα λήξη<CityDateInput name="expiresOn" required/></label>
            <label>Επόμενη πληρωμή (προαιρετικό)<CityDateInput name="nextDueOn"/></label>
          </div>
        </fieldset>
        <div className="city-client-actions">
          <button type="submit" className="button button-green" disabled={busy}>Η ανανέωση ολοκληρώθηκε</button>
          <button type="button" className={outline} onClick={()=>setRenew(null)}>Κλείσιμο</button>
        </div>
      </form>}
      {!page&&!error&&<p role="status">Ανάκτηση υπηρεσιών…</p>}
      {page&&page.subscriptions.length===0&&<p>Δεν υπάρχουν καταχωρισμένες υπηρεσίες.</p>}
      {page&&page.subscriptions.length>0&&<div className="scroll-x"><table>
        <thead><tr><th>Πελάτης και υπηρεσία</th><th>Χρέωση</th><th>Επόμενη πληρωμή</th><th>Λήξη υπηρεσίας</th><th>Κατάσταση</th><th>Ενέργειες</th></tr></thead>
        <tbody>{page.subscriptions.map(s=><tr key={s.id}>
          <td data-label="Πελάτης και υπηρεσία"><b>{s.title}</b>
            <details style={{whiteSpace:'normal',maxWidth:360}}><summary>Ανάλυση χρέωσης</summary>
            <p>{s.description||'Χωρίς περιγραφή'}</p><small>Ημέρες ειδοποιήσεων · {s.reminder_days.join(', ')}</small></details><small><Link href={'/clients/'+s.client_id}>{s.client_name}</Link></small>
            {(s.domain||s.provider)&&<small>{[s.domain,s.provider].filter(Boolean).join(' · ')}</small>}</td>
          <td data-label="Χρέωση">{money(s.total_cents,s.currency)} / {s.billing_months} μ.
            {s.cost_cents!==null&&<small>Κόστος {money(s.cost_cents,s.currency)}</small>}</td>
          <td data-label="Επόμενη πληρωμή">{s.kind==='recurring'&&s.expires_on&&s.next_due_on>s.expires_on?'—':dateLabel(s.next_due_on)}</td><td data-label="Λήξη υπηρεσίας">{dateLabel(s.expires_on)}</td><td data-label="Κατάσταση">{statusLabel(s)}</td>
          <td data-label="Ενέργειες"><div className="city-client-actions">
            {s.last_document_id&&<a href={'/api/city/financial/documents/'+s.last_document_id} className={outline}>Προτιμολόγιο PDF</a>}
            {awaitingRenewal(s)&&<button type="button" className={outline} onClick={()=>{setCreate(false);setRenew(s);}}>Καταχώριση ανανέωσης</button>}
            {s.state==='cancelled'&&<button type="button" className={outline} disabled={busy} onClick={()=>{
              if(confirm('Επαναφορά σε παύση για έλεγχο των ημερομηνιών; Δεν θα αποσταλούν ειδοποιήσεις μέχρι τη συνέχιση.'))
                void save({action:'restore',id:s.id,version:s.version},'Η υπηρεσία επανήλθε σε παύση.');
            }}>Επαναφορά σε παύση</button>}
            {s.state!=='cancelled'&&<>
              <button type="button" className={outline} disabled={busy} onClick={()=>{
                if(s.state==='paused'&&!confirm('Ενεργοποίηση χρεώσεων και ειδοποιήσεων από την επόμενη πληρωμή '+dateLabel(s.next_due_on)+';'))return;
                void save(
                {action:'state',id:s.id,version:s.version,state:s.state==='paused'?'active':'paused'},'Η κατάσταση ενημερώθηκε.'
              )}}>{s.state==='paused'?'Συνέχιση':'Παύση'}</button>
              <button type="button" className={outline} disabled={busy} onClick={()=>{
                if (window.confirm('Να ακυρωθούν οι μελλοντικοί κύκλοι και ειδοποιήσεις για την υπηρεσία;'))
                  void save({action:'state',id:s.id,version:s.version,state:'cancelled'},'Η υπηρεσία ακυρώθηκε.');
              }}>Ακύρωση</button>
            </>}
            <DeleteRecord kind={s.kind==='recurring'?'subscription':'renewal'} id={s.id} version={s.version}
              title={s.client_name+' · '+s.title} disabled={busy||!!renew}
              onDeleted={()=>{setOffset(0);setRefresh(n=>n+1);setNotice(s.kind==='recurring'?'Η συνδρομή διαγράφηκε.':'Η ανανέωση διαγράφηκε.')}}/>
          </div></td>
        </tr>)}</tbody>
      </table></div>}
      <div className="city-client-actions">
        {offset>0&&<button type="button" className={outline} onClick={()=>setOffset(offset-30)}>Προηγούμενα</button>}
        {page?.more&&<button type="button" className={outline} onClick={()=>setOffset(offset+30)}>Επόμενα</button>}
      </div>
    </div>
  </section>;
}

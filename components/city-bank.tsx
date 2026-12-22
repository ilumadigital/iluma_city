'use client';
import {DeleteRecord} from './city-delete-record';
import {useLiveVersion} from './city-live';

import Link from 'next/link';
import { isOldDeposit } from '@/lib/city-deposit-date';
import { useEffect, useState, type FormEvent } from 'react';
import { centsInput, financialCurrencies, type FinancialCurrency } from '@/lib/city-financial-fields';

const url='/api/city/financial/bank';
const button='button button-outline';
const localDate=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Athens'}).format(new Date());
type Account = {id:string;name:string;beneficiary:string;iban:string;bic:string;currency:FinancialCurrency;active:boolean};
type Submission = {
  id:string;recipient_email:string|null;client_id:string;client_name:string;label:string;project_title:string;currency:FinancialCurrency;bank_name:string;
  declared_cents:string|null;deposited_on:string|null;depositor:string;notes:string;state:'pending'|'confirmed'|'rejected';
  created_at:string;reviewed_at:string|null;reviewed_by:string|null;review_note:string|null;
  payment_id:string|null;confirmed_cents:string|null;received_on:string|null;reversed:boolean;
  receipt_id:string|null;receipt_email_status:'queued'|'sent'|'failed'|'suppressed'|null;
};
type AccountPage={accounts:Account[];uploadConfigured:boolean};
type SubmissionsPage={submissions:Submission[];more:boolean};
const states={pending:'Σε έλεγχο',confirmed:'Επιβεβαιωμένη',rejected:'Απορρίφθηκε'};
const deliveryLabels={queued:'Απόδειξη στην ουρά',sent:'Η απόδειξη στάλθηκε',failed:'Η αποστολή απέτυχε',suppressed:'Η αποστολή παραλείφθηκε'};
const money=(cents:string,currency:FinancialCurrency)=>new Intl.NumberFormat('el-GR',{style:'currency',currency}).format(Number(cents)/100);

async function call<T>(path:string,signal:AbortSignal|undefined,body?:Record<string,unknown>) {
  const request = body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {};
  const response=await fetch(path,{...request,credentials:'same-origin',cache:'no-store',signal});
  const data=await response.json();
  if (!response.ok) throw new Error(data.error||'Η ενέργεια δεν ολοκληρώθηκε.');
  return data as T;
}

function useBankPage<T>(path:string) {
  const [data,setData] = useState<T|null>(null);
  const [failure,setFailure] = useState('');
  const [status,setStatus] = useState('');
  const [version,setVersion] = useState(0);
  const [busy,setBusy] = useState(false);
  const liveRevision=useLiveVersion('bank settings payments');
  useEffect(()=>{
    const controller=new AbortController();
    void call<T>(path,controller.signal).then(result=>setData(result))
      .catch(issue=>{if (!controller.signal.aborted) setFailure(issue.message);});
    return ()=>controller.abort();
  },[liveRevision,path,version]);
  async function save(values:Record<string,unknown>,message:string|((result:{oldDeposit?:boolean})=>string)) {
    if (busy) return false;
    setBusy(true);setFailure('');setStatus('');
    try {
      const result=await call<{oldDeposit?:boolean}>(url,undefined,values);
      setStatus(typeof message==='string'?message:message(result));window.dispatchEvent(new Event('city-refresh'));
      setVersion(current=>current+1);
      return true;
    } catch (issue) {
      setFailure(issue instanceof Error?issue.message:'Η ενέργεια δεν ολοκληρώθηκε.');
      setVersion(current=>current+1);
      return false;
    } finally {setBusy(false);}
  }
  return {data,failure,status,busy,save,reload:()=>{setStatus('');setFailure('');setVersion(v=>v+1)}};
}

export function CityBankAccounts() {
  const {data,failure,status,busy,save} = useBankPage<AccountPage>(url+'?view=accounts');
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget;
    if (await save({view:'accounts',action:'create',...Object.fromEntries(new FormData(form))},'Ο λογαριασμός προστέθηκε.')) form.reset();
  }
  return <section className="city-financial">
    <h3>Τραπεζικοί λογαριασμοί</h3>
    {failure&&<p role="alert">{failure}</p>}
    {status&&<p role="status">{status}</p>}
    {data&&<>
      <p>Υποβολή καταθετηρίου PDF {data.uploadConfigured?'ενεργή':'ανενεργή'}.</p>
      {data.accounts.length>0&&<div className="scroll-x"><table className="mobile-rows">
        <thead><tr><th>Τράπεζα</th><th>IBAN</th><th>Νόμισμα</th><th>Ενεργός</th></tr></thead>
        <tbody>{data.accounts.map(account=><tr key={account.id}>
          <td data-label="Τράπεζα">{account.name}<small>{account.beneficiary}</small></td><td data-label="IBAN">{account.iban}</td><td data-label="Νόμισμα">{account.currency}</td>
          <td data-label="Ενεργός"><button type="button" className={button} disabled={busy} onClick={()=>void save(
            {view:'accounts',action:'toggle',id:account.id,active:!account.active},'Ο λογαριασμός ενημερώθηκε.'
          )}>{account.active?'Απενεργοποίηση':'Ενεργοποίηση'}</button></td>
        </tr>)}</tbody>
      </table></div>}
      <form onSubmit={submit}><fieldset disabled={busy}><legend>Προσθήκη λογαριασμού</legend>
        <div className="city-financial-form">
          <label>Τράπεζα<input name="name" required maxLength={120}/></label>
          <label>Δικαιούχος<input name="beneficiary" required maxLength={160}/></label>
          <label>IBAN<input name="iban" required maxLength={50}/></label>
          <label>BIC<input name="bic" maxLength={11}/></label>
          <label>Νόμισμα<select name="currency">{financialCurrencies.map(currency=><option key={currency}>{currency}</option>)}</select></label>
          <label>Σειρά εμφάνισης<input name="order" type="number" defaultValue="0" min="0" max="9999"/></label>
          <label>Οδηγίες<textarea name="instructions" rows={3} maxLength={1000}/></label>
        </div>
        <button type="submit" className="button button-green">Αποθήκευση</button>
      </fieldset></form>
    </>}
  </section>;
}

export function CityBankSubmissions() {
  const [receivedOn,setReceivedOn] = useState('');
  const [offset,setOffset] = useState(0);
  const {data,failure,status,busy,save,reload} = useBankPage<SubmissionsPage>(url+'?offset='+offset);
  const [review,setReview] = useState<{submission:Submission;mode:'confirm'|'reject'}|null>(null);
  function removed() {
    setReview(null);
    if(data?.submissions.length===1 && offset>0)setOffset(offset-30);
    reload();
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!review) return;
    const values=Object.fromEntries(new FormData(event.currentTarget));
    if (await save({...values,action:review.mode,id:review.submission.id,sendReceipt:review.mode==='confirm'},
      review.mode==='reject'?'Το καταθετήριο απορρίφθηκε.':result=>result.oldDeposit
        ?'Η παλιά κατάθεση καταχωρίστηκε χωρίς αποστολή email.'
        :'Η είσπραξη καταχωρίστηκε και η απόδειξη μπήκε στην ουρά αποστολής.')) setReview(null);
  }
  const oldDeposit = review?.mode==='confirm' && isOldDeposit(receivedOn,review.submission.deposited_on);
  return <section className="city-financial">
    <h3>Καταθετήρια</h3>
    {failure&&<p role="alert">{failure}</p>}
    {status&&<p role="status">{status}</p>}
    {review&&<form key={review.submission.id+review.mode} onSubmit={submit}>
      <h4>{review.mode==='confirm'?'Επιβεβαίωση είσπραξης':'Απόρριψη καταθετηρίου'}</h4>
      <p><strong>{review.submission.client_name}</strong> · {review.submission.project_title} · {review.submission.label} · {review.submission.bank_name}</p>
      <p>Δηλωθέν ποσό: <strong>{review.submission.declared_cents?money(review.submission.declared_cents,review.submission.currency):'Δεν δηλώθηκε'}</strong>
        {review.submission.deposited_on?' · Κατάθεση '+review.submission.deposited_on.split('-').reverse().join('/'):''}</p>
      <p><a className={button} href={url+'/'+review.submission.id}>Λήψη καταθετηρίου PDF</a></p>
      {review.mode==='confirm'?<p role="note">Ελέγξτε την πραγματική πίστωση στην τράπεζα πριν επιβεβαιώσετε. Το δηλωθέν ποσό δεν αποτελεί επιβεβαίωση είσπραξης.</p>:
        <p role="note">Η απόρριψη δεν δημιουργεί είσπραξη και επιτρέπει νέα υποβολή διαφορετικού PDF.</p>}
      <fieldset disabled={busy}>
        <legend>Στοιχεία ελέγχου</legend>
        <div className="city-financial-form">
          {review.mode==='confirm'&&<>
            <label>Πραγματικό ποσό που πιστώθηκε ({review.submission.currency})<input name="amount" inputMode="decimal" required
              defaultValue={review.submission.declared_cents?centsInput(review.submission.declared_cents):''}
              placeholder="Ποσό από την τράπεζα" maxLength={20}/></label>
            <label>Ημερομηνία είσπραξης<input type="date" name="receivedOn" max={localDate()} value={receivedOn} onChange={e=>setReceivedOn(e.target.value)} required/></label>
            {!oldDeposit&&<label>Email για αυτή την απόδειξη
              <input type="email" name="deliveryEmail" required maxLength={254} defaultValue={review.submission.recipient_email??''}/>
            </label>}
            <label>Αναφορά τράπεζας<input name="reference" maxLength={160}/></label>
          </>}
          <label>{review.mode==='confirm'?'Σημείωση':'Αιτιολογία απόρριψης'}<textarea name="note" maxLength={1000} required={review.mode==='reject'}/></label>
        </div>
      </fieldset>
      {oldDeposit&&<p role="status">Παλιά κατάθεση (3+ ημερών). Η απόδειξη θα αποθηκευτεί χωρίς να σταλεί email στον πελάτη.</p>}
      <div className="city-client-actions">
        <button type="submit" className="button button-green" disabled={busy}>{review.mode==='reject'?'Απόρριψη':oldDeposit?'Επιβεβαίωση χωρίς email':'Επιβεβαίωση και αποστολή απόδειξης'}</button>
        <button type="button" className={button} disabled={busy} onClick={()=>setReview(null)}>Κλείσιμο</button>
      </div>
    </form>}
    {!data&&!failure&&<p role="status">Ανάκτηση καταθετηρίων…</p>}
    {data&&data.submissions.length===0&&<p>Δεν υπάρχουν καταθετήρια.</p>}
    {data&&data.submissions.length>0&&<div className="scroll-x"><table className="mobile-rows">
      <thead><tr><th>Πελάτης και έργο</th><th>Δηλωθείσα κατάθεση</th><th>Υποβολή</th><th>Κατάσταση</th><th>Ενέργειες</th></tr></thead>
      <tbody>{data.submissions.map(submission=><tr id={"bank-"+submission.id} key={submission.id} ref={node=>{if(node&&location.hash==="#"+node.id)node.scrollIntoView()}}>
        <td data-label="Πελάτης και έργο"><Link href={'/clients/'+submission.client_id}>{submission.client_name}</Link>
          <small>{submission.project_title} · {submission.label}</small></td>
        <td data-label="Δηλωθείσα κατάθεση">{submission.bank_name}{submission.declared_cents&&<small>{money(submission.declared_cents,submission.currency)}</small>}
          {submission.deposited_on&&<small>{submission.deposited_on.split('-').reverse().join('/')}</small>}
          {submission.depositor&&<small>{submission.depositor}</small>}
          {submission.notes&&<small>{submission.notes}</small>}</td>
        <td data-label="Υποβολή">{new Date(submission.created_at).toLocaleDateString('el-GR',{timeZone:'Europe/Athens'})}</td>
        <td data-label="Κατάσταση">{submission.reversed?'Αντιλογισμένη':states[submission.state]}
          {submission.confirmed_cents&&<small>Πίστωση · {money(submission.confirmed_cents,submission.currency)}</small>}
          {submission.reviewed_at&&<small>{new Date(submission.reviewed_at).toLocaleDateString('el-GR',{timeZone:'Europe/Athens'})}</small>}
          {submission.receipt_email_status&&<small>{deliveryLabels[submission.receipt_email_status]}</small>}
          {submission.reviewed_by&&<small>Ελεγκτής: {submission.reviewed_by}</small>}{submission.review_note&&<small>{submission.review_note}</small>}</td>
        <td data-label="Ενέργειες"><div className="city-client-actions">
          <a className={button} href={url+'/'+submission.id}>Καταθετήριο PDF</a>
          {submission.receipt_id&&<a className={button} href={'/api/city/financial/documents/'+submission.receipt_id}>Απόδειξη PDF</a>}
          {submission.payment_id&&submission.confirmed_cents&&!submission.reversed?
            <DeleteRecord kind="payment" id={submission.payment_id} disabled={busy}
              title={[submission.client_name,submission.project_title,submission.received_on?.split('-').reverse().join('/'),money(submission.confirmed_cents,submission.currency)].join(' · ')}
              paidCents={submission.confirmed_cents} paid={money(submission.confirmed_cents,submission.currency)} onDeleted={removed}/>:
            <DeleteRecord kind="deposit" id={submission.id} state={submission.state} disabled={busy}
              title={[submission.client_name,submission.project_title,submission.bank_name,submission.deposited_on?.split('-').reverse().join('/'),submission.declared_cents&&money(submission.declared_cents,submission.currency)].filter(Boolean).join(' · ')} onDeleted={removed}/>}
          {submission.state==='pending'&&<>
            <button type="button" className={button} disabled={busy} onClick={()=>{setReceivedOn(submission.deposited_on??localDate());setReview({submission,mode:'confirm'})}}>Έλεγχος και απόδειξη</button>
            <button type="button" className={button} onClick={()=>setReview({submission,mode:'reject'})}>Απόρριψη</button>
          </>}
        </div></td>
      </tr>)}</tbody>
    </table></div>}
    {(offset>0||data?.more)&&<div className="city-client-actions">
      {offset>0&&<button type="button" className={button} onClick={()=>setOffset(offset-30)}>Προηγούμενα</button>}
      {data?.more&&<button type="button" className={button} onClick={()=>setOffset(offset+30)}>Επόμενα</button>}
    </div>}
  </section>;
}

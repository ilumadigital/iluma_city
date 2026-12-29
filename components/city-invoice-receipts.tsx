'use client';
import { cityDate } from '@/lib/city-dates';
import { CityDateInput } from './city-date-input';

import { useState, type FormEvent } from 'react';
import { centsInput } from '@/lib/city-financial-fields';
import { receivedCents, receiptCents, type InvoiceReceipt, type InvoiceReceipts } from '@/lib/city-receipt-amounts';

const eur = new Intl.NumberFormat('el-GR',{style:'currency',currency:'EUR'});
const money = (cents:bigint)=>eur.format(Number(cents)/100);
const today = ()=>new Intl.DateTimeFormat('sv-SE',{
  timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'
}).format(new Date());

type AvailablePayment = {id:string; received_on:string; amount_cents:string; available_cents:string; reference:string};

export function CityInvoiceReceipts({mark,receipts,onSaved}:{
  mark:string; receipts:InvoiceReceipts; onSaved:(entries:Record<string,InvoiceReceipt[]>)=>void;
}) {
  const [form,setForm]=useState<{id:string;amount:string;date:string}|null>(null);
  const [busy,setBusy]=useState(false);
  const [reconciliation,setReconciliation]=useState<{id:string;paymentId:string;amount:string;payments:AvailablePayment[]}|null>(null);
  const [unlink,setUnlink]=useState<{id:string;reason:string}|null>(null);
  const [error,setError]=useState('');
  const paid=receivedCents(receipts.entries);
  const credit=BigInt(receipts.creditCents);
  const total=receipts.collectibleCents===null ? null : BigInt(receipts.collectibleCents);
  const balance=total!==null ? total-paid : null;
  const eligible=Boolean(receipts.token&&balance!==null&&balance>BigInt(0));
  const entered=form ? receiptCents(form.amount) : null;

  async function send(payload: object) {
    if (busy) return;
    setBusy(true);setError('');
    try {
      const response=await fetch('/api/city/mydata/receipts',{
        method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({mark,...payload})
      });
      const result=await response.json() as {entries?:InvoiceReceipt[];error?:string};
      if (!response.ok || !result.entries) throw new Error(result.error||'Η καταχώριση δεν ολοκληρώθηκε.');
      onSaved({[mark]:result.entries});
      setForm(null);
    } catch (caught) {
      setError(caught instanceof Error?caught.message:'Η καταχώριση δεν ολοκληρώθηκε.');
    } finally {setBusy(false);}
  }

  async function reconcile(payload:Record<string,unknown>) {
    if (busy) return;
    setBusy(true);setError('');
    try {
      const response=await fetch('/api/city/mydata/receipts/reconcile',{
        method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({mark,token:receipts.token,...payload})
      });
      const result=await response.json() as {entries?:InvoiceReceipt[];payments?:AvailablePayment[];error?:string};
      if (!response.ok) throw new Error(result.error||'Η αντιστοίχιση δεν ολοκληρώθηκε.');
      if (result.payments) setReconciliation({id:crypto.randomUUID(),paymentId:'',amount:'',payments:result.payments});
      if (result.entries) {
        onSaved({[mark]:result.entries});
        setReconciliation(null);setUnlink(null);
      }
    } catch (issue) {
      setError(issue instanceof Error?issue.message:'Η αντιστοίχιση δεν ολοκληρώθηκε.');
    } finally {setBusy(false);}
  }

  async function voidBatch(id:string) {
    if (busy || !window.confirm('Να ακυρωθεί η κοινή είσπραξη σε όλα τα τιμολόγιά της;')) return;
    setBusy(true);setError('');
    try {
      const response=await fetch('/api/city/mydata/receipts/batch',{
        method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'void',id})
      });
      const result=await response.json() as {entries?:Record<string,InvoiceReceipt[]>;error?:string};
      if (!response.ok||!result.entries) throw new Error(result.error||'Η ακύρωση δεν ολοκληρώθηκε.');
      onSaved(result.entries);
    } catch (caught) {
      setError(caught instanceof Error?caught.message:'Η ακύρωση δεν ολοκληρώθηκε.');
    } finally {setBusy(false);}
  }

  function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || !receipts.token || !entered || balance===null || entered>balance) return;
    void send({action:'record',id:form.id,amount:form.amount,receivedOn:form.date,token:receipts.token});
  }

  return <div style={{minWidth:190}}>
    {receipts.creditReview&&<strong>Συμψηφισμός για έλεγχο</strong>}
    {credit>BigInt(0)&&<small style={{display:'block'}}>Συμψηφίστηκαν {money(credit)}</small>}
    {paid>BigInt(0)&&<small style={{display:'block'}}>Εισπράξεις {money(paid)}</small>}
    {balance===null ? paid===BigInt(0)&&!receipts.creditReview&&'—' :
      balance<BigInt(0) ? <strong>Πλεόνασμα {money(-balance)} · Για έλεγχο</strong> :
      balance===BigInt(0) ? <strong>{paid>BigInt(0)?'Εξοφλημένο':credit>BigInt(0)?'Καλύφθηκε από πιστωτικό':'Μηδενικό υπόλοιπο'}</strong> :
      <strong>Απομένουν {money(balance)}</strong>}
    {eligible&&balance!==null&&!form&&!reconciliation&&!unlink&&<div className="city-client-actions"><button type="button" className="button button-outline" disabled={busy}
      onClick={()=>{setError('');setForm({id:crypto.randomUUID(),amount:(Number(balance)/100).toFixed(2),date:today()});}}>
      Καταχώριση είσπραξης
    </button><button type="button" className="button button-outline" disabled={busy}
      onClick={()=>void reconcile({action:'list'})}>Σύνδεση υπάρχουσας είσπραξης</button></div>}
    {eligible&&form&&<form onSubmit={record} style={{display:'grid',gap:6,marginTop:8}}>
      <label>Ποσό (€)<input autoFocus inputMode="decimal" required value={form.amount}
        maxLength={17} disabled={busy} onChange={event=>setForm({...form,amount:event.target.value})}/></label>
      <label>Ημερομηνία<CityDateInput required value={form.date} disabled={busy}
        onValueChange={iso => setForm({...form,date:iso})}/></label>
      <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>
        <button className="button button-green" disabled={busy||!entered||balance===null||entered>balance||!form.date}>
          {busy?'Αποθήκευση…':'Αποθήκευση'}
        </button>
        <button className="button button-outline" type="button" disabled={busy}
          onClick={()=>{setForm(null);setError('');}}>Κλείσιμο</button>
      </div>
    </form>}
    {reconciliation&&<form onSubmit={event=>{
      event.preventDefault();
      if (reconciliation.paymentId) void reconcile({action:'link',id:reconciliation.id,paymentId:reconciliation.paymentId,amount:reconciliation.amount});
    }} className="city-financial-form">
      {reconciliation.payments.length>0?<><label>Είσπραξη συμφωνίας
        <select required disabled={busy} value={reconciliation.paymentId} onChange={event=>{
          const payment=reconciliation.payments.find(row=>row.id===event.target.value);
          const available=BigInt(payment?.available_cents??'0');
          const maxAmount=balance!==null&&balance<available?balance:available;
          setReconciliation({...reconciliation,paymentId:event.target.value,amount:maxAmount>BigInt(0)?centsInput(String(maxAmount)):''});
        }}>
          <option value="">Επίλεξε είσπραξη</option>
          {reconciliation.payments.map(payment=><option value={payment.id} key={payment.id}>
            {cityDate(payment.received_on)} · {money(BigInt(payment.available_cents))} διαθέσιμα {payment.reference?' · '+payment.reference:''}
          </option>)}
        </select>
      </label>
      <label>Ποσό αντιστοίχισης<input inputMode="decimal" maxLength={20} disabled={busy} required
        value={reconciliation.amount} onChange={event=>setReconciliation({...reconciliation,amount:event.target.value})}/></label>
      <button type="submit" className="button button-green" disabled={busy||!reconciliation.paymentId||!receiptCents(reconciliation.amount)}>Αντιστοίχιση</button></>:
        <p>Δεν υπάρχουν διαθέσιμες εισπράξεις συμφωνιών σε ευρώ.</p>}
      <button type="button" className="button button-outline" onClick={()=>setReconciliation(null)}>Κλείσιμο</button>
    </form>}
    {unlink&&<form className="city-financial-form" onSubmit={event=>{
      event.preventDefault();
      void reconcile({action:'unlink',id:unlink.id,reason:unlink.reason});
    }}>
      <label>Αιτιολογία αποσύνδεσης<input maxLength={1000} required disabled={busy}
        value={unlink.reason} onChange={event=>setUnlink({...unlink,reason:event.target.value})}/></label>
      <button type="submit" className="button button-green" disabled={busy||!unlink.reason.trim()}>Αποσύνδεση</button>
      <button type="button" className="button button-outline" onClick={()=>setUnlink(null)}>Κλείσιμο</button>
    </form>}
    {receipts.entries.length>0&&<details style={{marginTop:8}}>
      <summary>Ιστορικό εισπράξεων</summary>
      <ul>{receipts.entries.map(entry=><li key={entry.id}>
        {cityDate(entry.received_on)} · {money(BigInt(entry.cents))}
        {entry.batch_id?' · Κοινή είσπραξη':''}
        {entry.financial_payment_id?' · Είσπραξη συμφωνίας':''}
        {entry.voided?' · Ακυρωμένη':entry.financial_payment_id
          ?<button type="button" className="button button-outline" disabled={busy}
            onClick={()=>{setForm(null);setReconciliation(null);setUnlink({id:entry.id,reason:''});}}>Αποσύνδεση</button>
          :<button type="button" className="button button-outline" disabled={busy}
          onClick={()=>{
            if (entry.batch_id) void voidBatch(entry.batch_id);
            else if (window.confirm('Να ακυρωθεί αυτή η καταχώριση είσπραξης;')) void send({action:'void',id:entry.id});
          }}>{entry.batch_id?'Ακύρωση κοινής είσπραξης':'Ακύρωση είσπραξης'}</button>}
      </li>)}</ul>
    </details>}
    {error&&<p role="alert">{error}</p>}
  </div>;
}

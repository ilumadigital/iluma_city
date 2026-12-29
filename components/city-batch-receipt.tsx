'use client';
import { cityDate } from '@/lib/city-dates';
import { CityDateInput } from './city-date-input';

import { useState, type FormEvent } from 'react';
import { allocateReceipt, receiptCents, type InvoiceReceipt } from '@/lib/city-receipt-amounts';

type EligibleInvoice = { mark:string; label:string; date:string; balance:bigint; token:string };
const centsToInput=(cents:bigint)=>String(cents/BigInt(100))+'.'+String(cents%BigInt(100)).padStart(2,'0');
const euros=new Intl.NumberFormat('el-GR',{style:'currency',currency:'EUR'});

export function CityBatchReceipt({invoices,onSaved}:{
  invoices:EligibleInvoice[]; onSaved:(entries:Record<string,InvoiceReceipt[]>)=>void;
}) {
  const [picked,setPicked]=useState<string[]>([]);
  const [amount,setAmount]=useState<string|null>(null);
  const [date,setDate]=useState(()=>new Intl.DateTimeFormat('sv-SE',{
    timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'
  }).format(new Date()));
  const [id,setId]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const selected=invoices.filter(invoice=>picked.includes(invoice.mark));
  const combined=selected.reduce((sum,invoice)=>sum+invoice.balance,BigInt(0));
  const display=amount??(combined>BigInt(0)?centsToInput(combined):'');
  const cents=receiptCents(display);
  const {allocations,remainder}=allocateReceipt(cents??BigInt(0),selected);

  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy||!date||!cents||allocations.length<2||remainder!==BigInt(0)) return;
    const requestId=id||crypto.randomUUID();
    setId(requestId);setBusy(true);setError('');setNotice('');
    try {
      const response=await fetch('/api/city/mydata/receipts/batch',{
        method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id:requestId,action:'record',receivedOn:date,amount:display,
          allocations:allocations.map(({invoice,cents})=>({
            mark:invoice.mark,token:invoice.token,amount:centsToInput(cents)
          }))})
      });
      const result=await response.json() as {entries?:Record<string,InvoiceReceipt[]>;error?:string};
      if (!response.ok||!result.entries) throw new Error(result.error||'Η καταχώριση δεν ολοκληρώθηκε.');
      onSaved(result.entries);
      setPicked([]);setAmount(null);setId('');setNotice('Η είσπραξη κατανεμήθηκε στα επιλεγμένα τιμολόγια.');
    } catch (caught) {
      setError(caught instanceof Error?caught.message:'Η καταχώριση δεν ολοκληρώθηκε.');
    } finally {setBusy(false);}
  }

  if (invoices.length<2 && !notice) return null;
  return <details style={{margin:'12px 0'}}>
    <summary>Κοινή είσπραξη για πολλά τιμολόγια</summary>
    <form onSubmit={save} style={{display:'grid',gap:10,margin:'12px 0',maxWidth:580}}>
      <fieldset disabled={busy}>
        <legend>Επίλεξε τουλάχιστον δύο τιμολόγια</legend>
        <div style={{maxHeight:220,overflow:'auto'}}>
          {invoices.map(invoice=><label key={invoice.mark} style={{display:'block',padding:4}}>
            <input type="checkbox" checked={picked.includes(invoice.mark)}
              disabled={picked.length>=20&&!picked.includes(invoice.mark)}
              onChange={event=>{
                setPicked(event.target.checked?[...picked,invoice.mark]:picked.filter(mark=>mark!==invoice.mark));
                setId('');setNotice('');
              }}/>
            {' '}{cityDate(invoice.date)} · {invoice.label} · {euros.format(Number(invoice.balance)/100)}
          </label>)}
        </div>
      </fieldset>
      <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>
        <label>Ποσό είσπραξης (€)<input style={{display:'block'}} inputMode="decimal" maxLength={17}
          value={display} disabled={busy} onChange={event=>{setAmount(event.target.value);setId('');}} required/></label>
        <label>Ημερομηνία<CityDateInput style={{display:'block'}} value={date} disabled={busy}
          onValueChange={iso => {setDate(iso);setId('');}} required/></label>
      </div>
      {allocations.length>0&&<div>
        <strong>Κατανομή από το παλαιότερο τιμολόγιο</strong>
        <ul>{allocations.map(({invoice,cents})=><li key={invoice.mark}>
          {cityDate(invoice.date)} · {invoice.label} · {euros.format(Number(cents)/100)}
        </li>)}</ul>
      </div>}
      {remainder>BigInt(0)&&<p role="status">Περισσεύουν {euros.format(Number(remainder)/100)}. Επίλεξε κι άλλα τιμολόγια ή μείωσε το ποσό.</p>}
      {cents&&selected.length>=2&&allocations.length===1?<p>Το ποσό καλύπτει μόνο ένα τιμολόγιο.</p>:null}
      <button className="button button-green" disabled={busy||!date||!cents||allocations.length<2||remainder!==BigInt(0)}>
        {busy?'Αποθήκευση…':'Αποθήκευση κοινής είσπραξης'}
      </button>
      {error&&<p role="alert">{error}</p>}
      {notice&&<p role="status">{notice}</p>}
    </form>
  </details>;
}

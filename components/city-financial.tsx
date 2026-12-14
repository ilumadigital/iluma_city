'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { agreementTotals, centsInput, financialCurrencies, installmentPlan, type FinancialCurrency,
  type FinancialInstallmentDraft } from '@/lib/city-financial-fields';
import type { FinancialAgreement, FinancialPayment, FinancialReceivable, FinancialWorkspace } from '@/lib/city-financial-types';

export type Customer = { id: string; name: string; email: string | null };
type FormDraft = Omit<FinancialInstallmentDraft,'amountCents'> & { key:string };
type Save = (action:Record<string,unknown>)=>Promise<boolean>;
const euro = (cents:string,currency:FinancialCurrency) => new Intl.NumberFormat('el-GR',{style:'currency',currency}).format(Number(cents)/100);
const dateLabel = (date:string|null) => date ? date.split('-').reverse().join('/') : '—';
const localDate = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Athens'}).format(new Date());
const emailStatus: Record<string,string> = {queued:'Email σε αναμονή',sent:'Email στάλθηκε',suppressed:'Το email παραλείφθηκε',failed:'Αποτυχία email'};
const methods = {bank_transfer:'Τραπεζική μεταφορά',cash:'Μετρητά',other:'Άλλος τρόπος'} as const;

async function request<T>(path:string, options:RequestInit={}) {
  const response = await fetch(path,{...options,cache:'no-store',credentials:'same-origin'});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error||'Η ενέργεια δεν ολοκληρώθηκε.');
  return data as T;
}

function ActionBar({children}:{children:ReactNode}) {
  return <div className="city-client-actions">{children}</div>;
}

function CurrencySelect({value,name='currency'}:{value:FinancialCurrency;name?:string}) {
  return <select name={name} defaultValue={value}>{financialCurrencies.map(currency=>
    <option key={currency}>{currency}</option>)}</select>;
}

export function CustomerPicker({chosen,onChoose}:{chosen:Customer|null;onChoose:(client:Customer|null)=>void}) {
  const [query,setQuery] = useState('');
  const [rows,setRows] = useState<Customer[]>([]);
  const [status,setStatus] = useState('');
  useEffect(()=>{
    if (chosen) return;
    const controller = new AbortController();
    const timer = window.setTimeout(()=>{
      void request<{clients:Customer[]}>('/api/city/clients?q='+encodeURIComponent(query),{signal:controller.signal})
        .then(data=>{setRows(data.clients);setStatus(data.clients.length?'':'Δεν βρέθηκαν πελάτες.');})
        .catch(error=>{if (!controller.signal.aborted) setStatus(error.message);});
    },200);
    return ()=>{window.clearTimeout(timer);controller.abort();};
  },[query,chosen]);
  if (chosen) return <p>{chosen.name} <button type="button" className="button button-outline" onClick={()=>onChoose(null)}>Αλλαγή πελάτη</button></p>;
  return <div className="city-financial-form">
    <label>Αναζήτηση πελάτη<input value={query} onChange={event=>setQuery(event.target.value)} placeholder="Επωνυμία, email ή ΑΦΜ"/></label>
    <label>Πελάτης<select value="" onChange={event=>onChoose(rows.find(row=>row.id===event.target.value)??null)}>
      <option value="">Επίλεξε πελάτη</option>
      {rows.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
    </select></label>
    {status&&<p role="status">{status}</p>}
  </div>;
}

function AgreementForm({client,draft,save,onClose,busy}:{
  client:Customer|null;draft:FinancialAgreement|null;save:Save;onClose:()=>void;busy:boolean;
}) {
  const [selected,setSelected] = useState<Customer|null>(draft ? {id:draft.client_id,name:draft.client_name,email:draft.recipient_email} : client);
  const [plan,setPlan] = useState<FormDraft[]>(()=>draft&&!(draft.draft_plan.length===1&&draft.draft_plan[0].label==='Εφάπαξ εξόφληση')
    ? draft.draft_plan.map((item,index)=>({...item,key:'saved-'+index})) : []);
  const [amount,setAmount] = useState(draft ? centsInput(draft.vat_included?draft.total_cents:draft.net_cents) : '');
  const [vat,setVat] = useState(draft ? centsInput(draft.vat_cents) : '0');
  const [vatIncluded,setVatIncluded] = useState(draft?.vat_included??true);
  const [emailPreview,setEmailPreview] = useState<{recipient:string|null;subject:string;text:string;html:string}|null>(null);
  const [previewError,setPreviewError] = useState('');
  const [previewBusy,setPreviewBusy] = useState(false);
  const agreementForm=useRef<HTMLFormElement>(null);
  let preview: ReturnType<typeof installmentPlan> | null = null;
  let error = '';
  try {
    preview = installmentPlan(BigInt(agreementTotals(amount,vat,vatIncluded).totalCents),plan);
  } catch (issue) {
    if (amount) error=issue instanceof Error ? issue.message : '';
  }
  function change(index:number,fields:Partial<FormDraft>) {
    setPlan(items=>items.map((item,pos)=>pos===index?{...item,...fields}:item));
  }
  function move(index:number,by:number) {
    setPlan(items=>{
      const copy=[...items];
      [copy[index],copy[index+by]]=[copy[index+by],copy[index]];
      return copy;
    });
  }
  function add() {
    setPlan(items=>[...items,{key:crypto.randomUUID(),label:items.length?'Δόση '+(items.length+1):'Προκαταβολή',
      basis:'percent',value:'',dueOn:null,activateOn:null,milestone:'',description:'',notes:''}]);
  }
  function formPayload(form:HTMLFormElement) {
    return {...Object.fromEntries(new FormData(form).entries()),clientId:selected?.id,id:draft?.id,version:draft?.version,
      amount,vat,vatIncluded,installments:plan};
  }
  async function previewOutput(format:'pdf'|'email') {
    const form=agreementForm.current;
    if (!selected||!form?.reportValidity()||!preview||previewBusy) return;
    const payload=formPayload(form);
    const tab=format==='pdf'?window.open('','_blank'):null;
    if (tab) tab.opener=null;
    setPreviewError('');setPreviewBusy(true);
    try {
      const response=await fetch('/api/city/financial?preview='+format,{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      if (!response.ok) throw new Error((await response.json()).error);
      if (format==='email') setEmailPreview(await response.json());
      else {
        const url=URL.createObjectURL(await response.blob());
        if (tab) tab.location.href=url;
        else {
          const link=document.createElement('a');
          link.href=url;link.download='proforma-preview.pdf';link.click();
        }
        window.setTimeout(()=>URL.revokeObjectURL(url),60000);
      }
    } catch (issue) {
      tab?.close();
      setPreviewError(issue instanceof Error?issue.message:'Η προεπισκόπηση απέτυχε.');
    } finally {setPreviewBusy(false);}
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !preview || busy || previewBusy) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (await save({...formPayload(event.currentTarget),action:'save',
      intent:submitter instanceof HTMLButtonElement&&submitter.value==='finalize'?'finalize':'draft'})) onClose();
  }
  return <form ref={agreementForm} onSubmit={submit}>
    <h3>{draft?'Επεξεργασία πρόχειρου':'Νέα οικονομική συμφωνία'}</h3>
    {!client&&!draft&&<CustomerPicker chosen={selected} onChoose={setSelected}/>}
    <fieldset disabled={busy}>
      <legend>Στοιχεία έργου</legend>
      <div className="city-financial-form">
        <label>Τίτλος<input name="title" defaultValue={draft?.title} maxLength={160} required/></label>
        <label>Κατηγορία<input name="category" defaultValue={draft?.category} maxLength={100}/></label>
        <label>Ημερομηνία συμφωνίας<input name="agreedOn" type="date" defaultValue={draft?.agreed_on??localDate()} required/></label>
        <label>Αναφορά προσφοράς<input name="offerReference" defaultValue={draft?.offer_reference} maxLength={160}/></label>
        <label>Έναρξη<input name="startsOn" type="date" defaultValue={draft?.starts_on??''}/></label>
        <label>Εκτιμώμενη ολοκλήρωση<input name="endsOn" type="date" defaultValue={draft?.ends_on??''}/></label>
        <label>Email παραλήπτη<input name="recipientEmail" type="email" key={selected?.id}
          defaultValue={draft?.recipient_email??selected?.email??''} maxLength={254}/></label>
        <label>Περιγραφή<textarea name="description" defaultValue={draft?.description} maxLength={3000} rows={2}/></label>
        <label>Εσωτερικές σημειώσεις<textarea name="notes" defaultValue={draft?.notes} maxLength={3000} rows={2}/></label>
      </div>
    </fieldset>
    <fieldset disabled={busy}>
      <legend>Πληρωμή έργου</legend>
      <div className="city-financial-form">
        <label>Συμφωνημένο ποσό<input inputMode="decimal" value={amount} onChange={event=>setAmount(event.target.value)} required/></label>
        <label>Ποσό ΦΠΑ<input inputMode="decimal" value={vat} onChange={event=>setVat(event.target.value)} required/></label>
        <label>Υπολογισμός ΦΠΑ<select value={vatIncluded?'included':'excluded'} onChange={event=>setVatIncluded(event.target.value==='included')}>
          <option value="included">Ο ΦΠΑ περιλαμβάνεται</option><option value="excluded">Ο ΦΠΑ προστίθεται</option>
        </select></label>
        <label>Νόμισμα<CurrencySelect value={draft?.currency??'EUR'}/></label>
        {!plan.length&&<label>Λήξη εφάπαξ πληρωμής<input name="singleDueOn" type="date" defaultValue={draft?.draft_plan[0]?.dueOn??''}/></label>}
      </div>
      {plan.map((item,index)=><fieldset key={item.key}>
        <legend>Δόση {index+1}{preview ? ' · '+centsInput(preview[index].amountCents) : ''}</legend>
        <div className="city-financial-form">
          <label>Ονομασία<input value={item.label} maxLength={120} required onChange={event=>change(index,{label:event.target.value})}/></label>
          <label>Τύπος ποσού<select value={item.basis} onChange={event=>change(index,{basis:event.target.value==='fixed'?'fixed':'percent'})}>
            <option value="percent">Ποσοστό (%)</option><option value="fixed">Σταθερό ποσό</option></select></label>
          <label>{item.basis==='percent'?'Ποσοστό':'Ποσό'}<input inputMode="decimal" value={item.value} required onChange={event=>change(index,{value:event.target.value})}/></label>
          <label>Λήξη<input type="date" value={item.dueOn??''} onChange={event=>change(index,{dueOn:event.target.value})}/></label>
          {index>0&&<label>Ημερομηνία ενεργοποίησης<input type="date" value={item.activateOn??''} onChange={event=>change(index,{activateOn:event.target.value})}/></label>}
          <label>Ορόσημο<input value={item.milestone} maxLength={200} onChange={event=>change(index,{milestone:event.target.value})}/></label>
          <label>Περιγραφή<input value={item.description} maxLength={1000} onChange={event=>change(index,{description:event.target.value})}/></label>
          <label>Σημειώσεις<input value={item.notes} maxLength={1000} onChange={event=>change(index,{notes:event.target.value})}/></label>
        </div>
        <ActionBar>
          <button type="button" className="button button-outline" disabled={!index} aria-label={'Μετακίνηση δόσης '+(index+1)+' επάνω'} onClick={()=>move(index,-1)}>↑</button>
          <button type="button" className="button button-outline" disabled={index===plan.length-1} aria-label={'Μετακίνηση δόσης '+(index+1)+' κάτω'} onClick={()=>move(index,1)}>↓</button>
          <button type="button" className="button button-outline" onClick={()=>setPlan(items=>items.filter(row=>row.key!==item.key))}>Αφαίρεση</button>
        </ActionBar>
      </fieldset>)}
      <button type="button" className="button button-outline" disabled={plan.length>=100} onClick={add}>Προσθήκη δόσης</button>
    </fieldset>
    {preview&&<p>Συνολικό πληρωτέο ποσό {centsInput(agreementTotals(amount,vat,vatIncluded).totalCents)}</p>}
    {error&&<p role="status">{error}</p>}
    {previewError&&<p role="alert">{previewError}</p>}
    {emailPreview&&<section aria-label="Προεπισκόπηση email">
      <h4>{emailPreview.subject}</h4>
      <p>Παραλήπτης {emailPreview.recipient??'Δεν έχει οριστεί'}</p>
      <iframe title="Μορφοποιημένη προεπισκόπηση email" sandbox="" srcDoc={emailPreview.html}
        style={{width:'100%',height:550,border:'1px solid #e4e4e4',borderRadius:8}}/>
      <details><summary>Κείμενο email</summary><p style={{whiteSpace:'pre-wrap'}}>{emailPreview.text}</p></details>
      <p>Ο σύνδεσμος πληρωμής δημιουργείται κατά την οριστικοποίηση.</p>
    </section>}
    <ActionBar>
      <button className="button button-outline" type="button" disabled={busy||previewBusy||!selected||!preview}
        onClick={()=>void previewOutput('pdf')}>Προεπισκόπηση PDF</button>
      <button className="button button-outline" type="button" disabled={busy||previewBusy||!selected||!preview}
        onClick={()=>void previewOutput('email')}>Προεπισκόπηση email</button>
      <button className="button button-outline" type="submit" value="draft" disabled={busy||previewBusy||!selected||!preview}>Αποθήκευση πρόχειρου</button>
      <button className="button button-green" type="submit" value="finalize" disabled={busy||previewBusy||!selected||!preview}>Οριστικοποίηση και δημιουργία αιτήματος</button>
      <button className="button button-outline" type="button" onClick={onClose}>Κλείσιμο</button>
    </ActionBar>
  </form>;
}

type ReceiptAction = {kind:'collect';target?:FinancialReceivable;agreement?:FinancialAgreement}
  | {kind:'allocate'|'reverse';payment:FinancialPayment};
const remaining = (row:FinancialReceivable) => BigInt(row.amount_cents)-BigInt(row.paid_cents);
const credit = (payment:FinancialPayment) => BigInt(payment.amount_cents)-BigInt(payment.allocated_cents);

function ReceiptForm({action,client,view,save,close,busy}:{
  action:ReceiptAction;client:Customer;view:FinancialWorkspace;save:Save;close:()=>void;busy:boolean;
}) {
  const labels = {collect:'Καταχώριση είσπραξης',allocate:'Κατανομή πιστωτικού',reverse:'Αντιλογισμός είσπραξης'};
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data=Object.fromEntries(new FormData(event.currentTarget).entries());
    const row=action.kind==='collect'
      ? {currency:action.agreement?.currency??data.currency,receivableId:action.target?.id}
      : {paymentId:action.payment.id};
    if (await save({...data,...row,action:action.kind,clientId:client.id})) close();
  }
  return <form onSubmit={submit}>
    <h3>{labels[action.kind]}</h3>
    <fieldset disabled={busy}><legend>{client.name}</legend>
      <div className="city-financial-form">
      {action.kind==='collect'?<>
        {action.target&&action.agreement?<p>{action.agreement.title} · {action.target.label} · {euro(String(remaining(action.target)),action.agreement.currency)}</p>
          :<label>Νόμισμα<CurrencySelect value="EUR"/></label>}
        <label>Ποσό<input name="amount" inputMode="decimal" required/></label>
        <label>Ημερομηνία είσπραξης<input name="receivedOn" type="date" defaultValue={localDate()} required/></label>
        <label>Τρόπος<select name="method">{Object.entries(methods).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        <label>Αναφορά<input name="reference" maxLength={160}/></label>
        <label>Σημειώσεις<textarea name="notes" maxLength={1000}/></label>
        <label className="city-financial-check"><input name="sendReceipt" type="checkbox"/> Αποστολή απόδειξης με email</label>
      </>:action.kind==='allocate'?<>
        <p>Διαθέσιμο πιστωτικό {euro(String(credit(action.payment)),action.payment.currency)}</p>
        <label>Δόση<select name="receivableId" defaultValue="" required>
          <option value="">Επίλεξε δόση</option>
          {view.agreements.filter(agreement=>agreement.currency===action.payment.currency).flatMap(agreement=>
            view.receivables.filter(row=>row.agreement_id===agreement.id&&remaining(row)>BigInt(0)).map(row=>
              <option key={row.id} value={row.id}>{agreement.title} · {row.label} · {euro(String(remaining(row)),agreement.currency)}</option>))}
        </select></label>
        <label>Ποσό κατανομής<input name="amount" inputMode="decimal" required/></label>
      </>:<>
        <p>Ποσό αντιλογισμού {euro(action.payment.amount_cents,action.payment.currency)}</p>
        <label>Ημερομηνία αντιλογισμού<input name="receivedOn" type="date" defaultValue={localDate()} required/></label>
        <label>Αιτιολογία<textarea name="reason" maxLength={1000} required/></label>
      </>}
      </div>
    </fieldset>
    <ActionBar>
      <button type="submit" className="button button-green" disabled={busy}>{labels[action.kind]}</button>
      <button type="button" className="button button-outline" onClick={close}>Κλείσιμο</button>
    </ActionBar>
  </form>;
}

function agreementStatus(row: FinancialReceivable) {
  if (remaining(row)===BigInt(0)) return 'Εξοφλημένη';
  if (!row.request_id) return 'Μη ενεργή';
  if (row.due_on&&row.due_on<localDate()) return row.paid_cents==='0'?'Ληξιπρόθεσμη':'Ληξιπρόθεσμη · μερική εξόφληση';
  return row.paid_cents==='0'?'Ενεργή':'Μερική εξόφληση';
}

export function CityFinancial({client}:{client?:Customer}) {
  const [data,setData] = useState<FinancialWorkspace|null>(null);
  const [version,setVersion] = useState(0);
  const [offset,setOffset] = useState(0);
  const [form,setForm] = useState<{draft:FinancialAgreement|null} | null>(null);
  const [receipt,setReceipt] = useState<ReceiptAction|null>(null);
  const [busy,setBusy] = useState(false);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const inFlight = useRef(false);
  const last = useRef<{key:string;body:string}|null>(null);
  const section = useRef<HTMLDivElement>(null);
  const clientId = client?.id;
  useEffect(()=>{
    const controller=new AbortController();
    const params=new URLSearchParams({offset:String(offset)});
    if (clientId) params.set('client',clientId);
    void request<FinancialWorkspace>('/api/city/financial?'+params,{signal:controller.signal})
      .then(result=>setData(current=>current&&offset ? {...result,agreements:[...current.agreements,...result.agreements],
        receivables:[...current.receivables,...result.receivables]} : result))
      .catch(issue=>{if (!controller.signal.aborted) setError(issue.message);})
      .finally(()=>{if (!controller.signal.aborted) setLoading(false);});
    return ()=>controller.abort();
  },[clientId,offset,version]);
  function refresh() {
    setLoading(true);
    setOffset(0);
    setVersion(value=>value+1);
  }
  async function save(action:Record<string,unknown>,testPaymentLink=false) {
    if (inFlight.current) return false;
    inFlight.current=true;
    setBusy(true);
    setError('');
    setNotice('');
    const path='/api/city/financial'+(testPaymentLink?'?delivery=test-payment-link':'');
    const body=JSON.stringify(action);
    const intent=path+'\n'+body;
    if (last.current?.body!==intent) last.current={body:intent,key:crypto.randomUUID()};
    try {
      const result=await request<{recipient?:string}>(path,{method:'POST',
        headers:{'Content-Type':'application/json','Idempotency-Key':last.current.key},body});
      last.current=null;
      if (testPaymentLink) {
        setNotice('Το δοκιμαστικό email υποβλήθηκε προς αποστολή στο '+result.recipient+'.');
        return true;
      }
      setNotice(action.action==='save'&&action.intent==='finalize'?
        'Η συμφωνία οριστικοποιήθηκε και ενεργοποιήθηκε η πρώτη απαίτηση.':'Η ενέργεια καταχωρίστηκε.');
      refresh();
      return true;
    } catch (issue) {
      setError(issue instanceof Error?issue.message:'Η καταχώριση απέτυχε.');
      return false;
    } finally {
      inFlight.current=false;
      setBusy(false);
    }
  }
  function editAgreement(draft:FinancialAgreement|null) {
    setReceipt(null);
    setForm({draft});
    section.current?.scrollIntoView({block:'start'});
  }
  function editReceipt(action:ReceiptAction) {
    setForm(null);
    setReceipt(action);
    section.current?.scrollIntoView({block:'start'});
  }
  return <div ref={section} className="city-financial">
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {loading&&<p role="status">Ανάκτηση οικονομικών στοιχείων…</p>}
    {!data&&!loading&&<button type="button" className="button button-outline" onClick={()=>{setError('');refresh();}}>Ανανέωση</button>}
    {data&&<>
      <ActionBar>
        <button type="button" className="button button-green" onClick={()=>editAgreement(null)}>Νέα συμφωνία</button>
        {client&&<button type="button" className="button button-outline" onClick={()=>editReceipt({kind:'collect'})}>Νέα είσπραξη</button>}
      </ActionBar>
      {form&&<AgreementForm key={form.draft?.id??'new'} client={client??null} draft={form.draft} save={save} busy={busy} onClose={()=>setForm(null)}/>}
      {receipt&&(client||receipt.kind==='collect'&&receipt.agreement)&&<ReceiptForm key={receipt.kind==='collect'?receipt.target?.id??'new':receipt.kind+receipt.payment.id}
        action={receipt} client={client??(
          receipt.kind==='collect'&&receipt.agreement
            ? {id:receipt.agreement.client_id,name:receipt.agreement.client_name,email:receipt.agreement.recipient_email}
            : {id:'',name:'',email:null}
        )} view={data} save={save} busy={busy} close={()=>setReceipt(null)}/>}
      {data.totals.map(totals=><dl className="city-statement-totals" key={totals.currency}>
        {([['Συμφωνημένα έργα',totals.agreed_cents],['Ενεργό υπόλοιπο',totals.open_cents],['Μελλοντικό υπόλοιπο',totals.future_cents],
          ['Εισπράξεις συμφωνιών και προκαταβολές',totals.collected_cents],['Διαθέσιμο πιστωτικό',totals.credit_cents]] as const).map(([label,amount])=>
          <div key={label}><dt>{label}</dt><dd>{euro(amount,totals.currency)}</dd></div>)}
      </dl>)}
      {data.agreements.length===0&&<p>Δεν υπάρχουν οικονομικές συμφωνίες.</p>}
      {data.agreements.map(agreement=><article className="city-financial-agreement" key={agreement.id}>
        <h3>{agreement.title}</h3>
        <p>{!client&&<><Link href={'/clients/'+agreement.client_id}>{agreement.client_name}</Link> · </>}
          {dateLabel(agreement.agreed_on)} · {euro(agreement.total_cents,agreement.currency)} · {agreement.finalized_at?'Οριστικοποιημένη':'Πρόχειρο'}</p>
        {agreement.description&&<p>{agreement.description}</p>}
        {agreement.finalized_at?<div className="scroll-x"><table>
          <thead><tr><th>Δόση</th><th>Λήξη</th><th>Ποσό</th><th>Υπόλοιπο</th><th>Κατάσταση</th><th>Ενέργειες</th></tr></thead>
          <tbody>{data.receivables.filter(row=>row.agreement_id===agreement.id).map(row=><tr key={row.id}>
            <td><b>{row.label}</b>{row.milestone&&<small>{row.milestone}</small>}</td>
            <td>{dateLabel(row.due_on)}{row.activate_on&&!row.request_id&&<small>Προγραμματισμός {dateLabel(row.activate_on)}</small>}</td>
            <td>{euro(row.amount_cents,agreement.currency)}</td><td>{euro(String(remaining(row)),agreement.currency)}</td>
            <td>{row.held?'Επισφαλές · εκτός πρόβλεψης':agreementStatus(row)}{row.email_status&&<small>{emailStatus[row.email_status]}</small>}</td>
            <td><ActionBar>
              {row.payment_url&&<a className="button button-outline" href={row.payment_url} target="_blank" rel="noreferrer">Σύνδεσμος πληρωμής</a>}
              {data.publicLinks&&!row.held&&row.request_id&&<button type="button" className="button button-outline" disabled={busy}
                onClick={()=>void save({action:'change_link',clientId:agreement.client_id,receivableId:row.id,
                  intent:row.payment_url?'revoke':'renew'})}>{row.payment_url?'Ανάκληση συνδέσμου':'Επανέκδοση συνδέσμου'}</button>}
              {row.document_id&&<a className="button button-outline" href={'/api/city/financial/documents/'+row.document_id}>Προτιμολόγιο PDF</a>}
              {!row.held&&row.document_id&&remaining(row)>BigInt(0)&&<a className="button button-outline"
                href={'/api/city/financial/documents/'+row.document_id+'?preview=card'} target="_blank" rel="noreferrer">Δοκιμή ποσού κάρτας</a>}
              {data.testPaymentLinkRecipient&&!row.held&&row.document_id&&remaining(row)>BigInt(0)&&<button
                type="button" className="button button-outline" disabled={busy}
                title={'Αποστολή στο '+data.testPaymentLinkRecipient}
                onClick={()=>void save({documentId:row.document_id},true)}>Επαναποστολή δοκιμαστικού link</button>}
              {!row.request_id&&remaining(row)>BigInt(0)&&<button type="button" className="button button-outline" disabled={busy}
                onClick={()=>void save({action:'activate',clientId:agreement.client_id,receivableId:row.id})}>Ενεργοποίηση</button>}
              {remaining(row)>BigInt(0)&&<button className="button button-outline" type="button" disabled={busy}
                onClick={()=>editReceipt({kind:'collect',target:row,agreement})}>Είσπραξη</button>}
            </ActionBar></td>
          </tr>)}</tbody>
        </table></div>:<button className="button button-outline" type="button" onClick={()=>editAgreement(agreement)}>Επεξεργασία πρόχειρου</button>}
      </article>)}
      {data.more&&<button type="button" className="button button-outline" disabled={loading||busy}
        onClick={()=>{setError('');setLoading(true);setOffset(data.agreements.length);}}>Φόρτωση περισσότερων</button>}
      {client&&data.payments.length>0&&<>
        <h3>Πρόσφατες εισπράξεις συμφωνιών και προκαταβολές</h3>
        <div className="scroll-x"><table><thead><tr><th>Ημερομηνία</th><th>Τρόπος</th><th>Ποσό</th><th>Ακατανέμητο</th><th>Ενέργειες</th></tr></thead>
          <tbody>{data.payments.map(payment=><tr key={payment.id}>
            <td>{dateLabel(payment.received_on)}</td><td>{methods[payment.method]}{payment.reference&&<small>{payment.reference}</small>}</td>
            <td>{payment.reversed_payment_id?'−':''}{euro(payment.amount_cents,payment.currency)}</td>
            <td>{payment.reversed||payment.reversed_payment_id?'Αντιλογισμός':euro(String(credit(payment)),payment.currency)}</td>
            <td><ActionBar>
              {payment.document_id&&<a className="button button-outline" href={'/api/city/financial/documents/'+payment.document_id}>Απόδειξη PDF</a>}
              {payment.email_status&&<small>{emailStatus[payment.email_status]}</small>}
              {!payment.reversed&&!payment.reversed_payment_id&&<>
              {credit(payment)>BigInt(0)&&<button type="button" className="button button-outline" onClick={()=>editReceipt({kind:'allocate',payment})}>Κατανομή</button>}
              <button type="button" className="button button-outline" onClick={()=>editReceipt({kind:'reverse',payment})}>Αντιλογισμός</button>
              </>}
            </ActionBar></td>
          </tr>)}</tbody>
        </table></div>
      </>}
    </>}
  </div>;
}

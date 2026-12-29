'use client';
import { CityDateInput } from './city-date-input';
import {InvoiceMarks} from './city-customer-documents';
import type {ClientInvoiceFiles} from '@/lib/city-client-statement';
import {CityEditor} from './city-editor';
import {DeleteRecord} from './city-delete-record';
import {useSearchParams} from 'next/navigation';
import {agreementViews,type AgreementView} from '@/lib/city-financial-types';
import {AgreementFilters,AgreementHeading} from './city-agreement-list';
import {useLiveVersion} from './city-live';

import {AgreementForm} from './city-agreement-form';
import {office,Sms} from './city-office';
import {isOldDeposit} from '@/lib/city-deposit-date';
import {receiptCents} from '@/lib/city-receipt-amounts';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { centsInput, financialCurrencies, type FinancialCurrency } from '@/lib/city-financial-fields';
import type { FinancialAgreement, FinancialPayment, FinancialReceivable, FinancialWorkspace } from '@/lib/city-financial-types';

export type Customer = { id: string; name: string; email: string | null };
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
  const liveRevision=useLiveVersion('clients');
  useEffect(()=>{
    if (chosen) return;
    const controller = new AbortController();
    const timer = window.setTimeout(()=>{
      void request<{clients:Customer[]}>('/api/city/clients?q='+encodeURIComponent(query),{signal:controller.signal})
        .then(data=>{setRows(data.clients);setStatus(data.clients.length?'':'Δεν βρέθηκαν πελάτες.');})
        .catch(error=>{if (!controller.signal.aborted) setStatus(error.message);});
    },200);
    return ()=>{window.clearTimeout(timer);controller.abort();};
  },[liveRevision,query,chosen]);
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

type ReceiptAction = {kind:'collect';target?:FinancialReceivable;agreement?:FinancialAgreement}
  | {kind:'allocate'|'reverse';payment:FinancialPayment};
const remaining = (row:FinancialReceivable) => BigInt(row.amount_cents)-BigInt(row.paid_cents);
const credit = (payment:FinancialPayment) => BigInt(payment.amount_cents)-BigInt(payment.allocated_cents);

function ReceiptForm({action,client,view,save,close,busy}:{
  action:ReceiptAction;client:Customer;view:FinancialWorkspace;save:Save;close:()=>void;busy:boolean;
}) {
  const [receivedOn,setReceivedOn]=useState(localDate);
  const [method,setMethod]=useState('bank_transfer');
  const [sendReceipt,setSendReceipt]=useState(false);
  const oldDeposit=method==='bank_transfer'&&isOldDeposit(receivedOn);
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
        <label>Ημερομηνία είσπραξης<CityDateInput name="receivedOn" value={receivedOn} onValueChange={iso => setReceivedOn(iso)} required/></label>
        <label>Τρόπος<select name="method" value={method} onChange={e=>setMethod(e.target.value)}>{Object.entries(methods).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        <label>Αναφορά<input name="reference" maxLength={160}/></label>
        <label>Σημειώσεις<textarea name="notes" maxLength={1000}/></label>
        {action.agreement?.draft_plan[0]?.receivedOn?<p role="status">Παλιά συμφωνία. Η απόδειξη θα αποθηκευτεί χωρίς αποστολή email.</p>:
          oldDeposit?<p role="status">Παλιά κατάθεση (3+ ημερών). Η απόδειξη θα αποθηκευτεί χωρίς να σταλεί email στον πελάτη.</p>:
          <>
            <label className="city-financial-check"><input name="sendReceipt" type="checkbox" checked={sendReceipt}
              onChange={event=>setSendReceipt(event.target.checked)}/> Αποστολή απόδειξης με email</label>
            {sendReceipt&&<label>Email για αυτή την απόδειξη
              <input name="deliveryEmail" type="email" required maxLength={254}
                defaultValue={action.agreement?.recipient_email??action.agreement?.client_email??client.email??''}/>
            </label>}
          </>}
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
        <label>Ημερομηνία αντιλογισμού<CityDateInput name="receivedOn" defaultValue={localDate()} required/></label>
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
  if (!row.request_id) return 'Σε αναμονή ενεργοποίησης';
  if (row.due_on&&row.due_on<localDate()) return row.paid_cents==='0'?'Ληξιπρόθεσμη':'Ληξιπρόθεσμη · μερική εξόφληση';
  return row.paid_cents==='0'?'Ενεργή':'Μερική εξόφληση';
}

function PendingEditor({agreement,rows,focus,save,busy,close}:{
  agreement:FinancialAgreement;rows:FinancialReceivable[];focus:string;save:Save;busy:boolean;close:()=>void
}){
  const [values,set]=useState(()=>rows.filter(r=>!r.request_id&&r.paid_cents==='0').map(r=>({
    id:r.id,label:r.label,amount:centsInput(r.amount_cents),dueOn:r.due_on||'',description:r.description
  })));
  const total=rows.filter(r=>!r.request_id&&r.paid_cents==='0').reduce((s,r)=>s+BigInt(r.amount_cents),BigInt(0));
  const sum=values.reduce((s,r)=>s+(receiptCents(r.amount)??BigInt(0)),BigInt(0));
  return <form onSubmit={async e=>{
    e.preventDefault();
    if(await save({action:'revise_pending',clientId:agreement.client_id,id:agreement.id,version:agreement.version,rows:values}))close()
  }}>
    <h4>Ημερομηνίες και επεξεργασία δόσεων</h4>
    <p>Η ημερομηνία είναι προθεσμία πληρωμής. Για αποστολή χρησιμοποίησε το «Αποστολή πληρωμής τώρα».</p>
    {values.map((v,i)=>{
      const update=(patch:Partial<typeof v>)=>set(list=>list.map(x=>x.id===v.id?{...x,...patch}:x));
      return <fieldset key={v.id} className="city-financial-form">
        <label>Ονομασία<input required maxLength={120} value={v.label} onChange={e=>update({label:e.target.value})}/></label>
        <label>Προθεσμία<CityDateInput autoFocus={focus===v.id} value={v.dueOn} onValueChange={iso => update({dueOn:iso})}/></label>
        <label>Ποσό ({agreement.currency})<input required readOnly={values.length===1} inputMode="decimal" value={v.amount} onChange={e=>update({amount:e.target.value})}/></label>
        <label>Περιγραφή<textarea maxLength={1000} value={v.description} onChange={e=>update({description:e.target.value})}/></label>
      </fieldset>
    })}
    <p aria-live="polite">Σύνολο σε αναμονή {euro(String(total),agreement.currency)} · Διαφορά {euro(String(total-sum),agreement.currency)}</p>
    <button className="button button-green" disabled={busy||sum!==total}>Αποθήκευση χωρίς αποστολή</button>
    <button className="button button-outline" type="button" onClick={close}>Ακύρωση</button>
  </form>
}

export function CityFinancial({client,files}:{client?:Customer;files?:ClientInvoiceFiles}) {
  const [editing,editPending]=useState('');
  const params=useSearchParams();
  const raw=params?.get('agreements') as AgreementView;
  const view=agreementViews.includes(raw)?raw:'current';
  const archive=view==='archive';
  const [query,search]=useState('');
  const [term,setTerm]=useState('');
  const [loaded,setLoaded]=useState('');
  const [focus,setFocus]=useState(()=>typeof window!=='undefined'&&/^#agreement-[0-9a-f-]{36}$/i.test(location.hash)?location.hash.slice(11):'');
  const scrolled=useRef('');
  const [allocation,setAllocation]=useState<FinancialWorkspace|null>(null);
  const [data,setData] = useState<FinancialWorkspace|null>(null);
  const [version,setVersion] = useState(0);
  const [offset,setOffset] = useState(0);
  const [form,setForm] = useState<{draft:FinancialAgreement|null} | null>(null);
  const [mail,setMail]=useState<{row:FinancialReceivable;agreement:FinancialAgreement}|null>(null);
  const [receipt,setReceipt] = useState<ReceiptAction|null>(null);
  const [busy,setBusy] = useState(false);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const inFlight = useRef(false);
  const last = useRef<{key:string;body:string}|null>(null);
  const section = useRef<HTMLDivElement>(null);
  const clientId = client?.id;
  const live=useLiveVersion('agreements payments clients office bank documents subscriptions proposals');
  const selection=JSON.stringify([clientId,view,term,focus]);
  function resetSearch(){
    search('');setTerm('');setOffset(0);setFocus('');editPending('');
  }
  function choose(next:AgreementView){
    resetSearch();
    const url=new URL(location.href);
    if(client)url.searchParams.set('view','projects');
    if(next==='current')url.searchParams.delete('agreements');
    else url.searchParams.set('agreements',next);
    url.hash='';
    window.history.replaceState(null,'',url);
  }
  useEffect(()=>{
    const timer=setTimeout(()=>{setTerm(query.trim());setOffset(0)},220);
    return ()=>clearTimeout(timer);
  },[query]);
  useEffect(()=>{
    window.addEventListener('city-agreement-pending',resetSearch);
    return ()=>window.removeEventListener('city-agreement-pending',resetSearch);
  },[]);
  useEffect(()=>{
    if(data&&focus&&loaded===selection&&scrolled.current!==focus){
      const target=document.getElementById('agreement-'+focus);
      if(target){target.scrollIntoView({block:'start'});scrolled.current=focus}
    }
  },[data,focus,selection,loaded]);
  useEffect(()=>{
    const controller=new AbortController();
    async function read(){
      let all:FinancialWorkspace|undefined;
      do {
        const params=new URLSearchParams({offset:String(all?.agreements.length??0),view,q:term});
        if(focus)params.set('focus',focus);
        if(clientId)params.set('client',clientId);
        const page:FinancialWorkspace=await request('/api/city/financial?'+params,{signal:controller.signal});
        all=all?{...page,agreements:[...all.agreements,...page.agreements],receivables:[...all.receivables,...page.receivables]}:page;
        if(!page.agreements.length)break;
      }while(all.more&&all.agreements.length<=offset);
      if(!controller.signal.aborted){setData(all);setLoaded(selection)}
    }
    void read().catch(issue=>{if(!controller.signal.aborted)setError(issue.message)})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false)});
    return ()=>controller.abort();
  },[clientId,offset,version,live,selection,view,term,focus]);
  function refresh() {
    setLoading(true);
    window.dispatchEvent(new Event('city-refresh'));setOffset(0);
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
      const result=await request<{recipient?:string;result?:{oldDeposit?:boolean;depositPaymentId?:string}}>(path,{method:'POST',
        headers:{'Content-Type':'application/json','Idempotency-Key':last.current.key},body});
      last.current=null;
      if (testPaymentLink) {
        setNotice('Το δοκιμαστικό email υποβλήθηκε προς αποστολή στο '+result.recipient+'.');
        return true;
      }
      setNotice(action.action==='email_installment'?'Το αίτημα πληρωμής μπήκε στην ουρά για '+action.deliveryEmail+'.':
        Array.isArray(action.invoiceMarks)?
        'Αποθηκεύτηκαν η συμφωνία και οι καταθέσεις χωρίς email. Αντιστοιχίσεις myDATA · '+action.invoiceMarks.filter(Boolean).length:
        action.action==='save'&&action.intent==='finalize'&&action.historical?
        'Η παλιά συμφωνία εξοφλήθηκε. Οι καταθέσεις καταχωρίστηκαν χωρίς αποστολή email.':
        result.result?.depositPaymentId?'Η συμφωνία και η παλιά κατάθεση καταχωρίστηκαν χωρίς αποστολή email.':
        result.result?.oldDeposit?'Η παλιά κατάθεση καταχωρίστηκε χωρίς αποστολή email.':
        action.action==='save'&&action.intent==='finalize'?
        (action.resolution==='approve'?'Εγκρίθηκε ο διακανονισμός.':action.resolution==='fallback'?'Διατηρήθηκε το αρχικό πλάνο.':'Η συμφωνία οριστικοποιήθηκε.')+
        ' Ενεργοποιήθηκε το πρώτο αίτημα πληρωμής.':'Η ενέργεια καταχωρίστηκε.');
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
    setError('');setForm({draft});
  }
  async function editReceipt(action:ReceiptAction) {
    // Credit allocations must remain independent of the search and status filters.
    if(action.kind==='allocate'&&clientId){
      setBusy(true);setError('');
      try{
        const path='/api/city/financial?client='+clientId+'&view=current';
        const all=await request<FinancialWorkspace>(path);
        while(all.more){
          const page=await request<FinancialWorkspace>(path+'&offset='+all.agreements.length);
          if(!page.agreements.length)break;
          all.agreements.push(...page.agreements);all.receivables.push(...page.receivables);all.more=page.more;
        }
        setAllocation(all);
      }catch(e){setError(e instanceof Error?e.message:'Αποτυχία φόρτωσης δόσεων.');return}
      finally{setBusy(false)}
    }

    setForm(null);
    setReceipt(action);
    section.current?.scrollIntoView({block:'start'});
  }
  return <div ref={section} className="city-financial">
    {mail&&<CityEditor title="Αποστολή αιτήματος πληρωμής" error={error} busy={busy} dismiss={()=>{setMail(null);setError('')}}>
      <form className="out-compose" onSubmit={async e=>{
        e.preventDefault();
        const deliveryEmail=String(new FormData(e.currentTarget).get('deliveryEmail')).trim();
        if(await save({action:'email_installment',clientId:mail.agreement.client_id,
          receivableId:mail.row.id,documentId:mail.row.document_id,previous:mail.row.last_email_id??null,
          remaining:remaining(mail.row).toString(),deliveryEmail}))setMail(null);
      }}>
        <strong>{mail.agreement.client_name} · {mail.agreement.title}</strong>
        <span>{mail.row.label} · Υπόλοιπο {euro(remaining(mail.row).toString(),mail.agreement.currency)}</span>
        <label>Email παραλήπτη
          <input type="email" name="deliveryEmail" required maxLength={254} disabled={busy}
            defaultValue={mail.agreement.recipient_email||mail.agreement.client_email||client?.email||''}/>
        </label>
        <small>Η διεύθυνση ισχύει μόνο για αυτή την αποστολή. Το email θα περιλαμβάνει τον ενεργό σύνδεσμο πληρωμής και το υπάρχον προτιμολόγιο PDF.</small>
        {mail.row.email_status==='sent'&&<strong>Έχει ήδη σταλεί email για αυτή τη δόση.</strong>}
        <button type="submit" className="button button-green" disabled={busy}>{busy?'Καταχώριση…':'Επιβεβαίωση αποστολής'}</button>
      </form>
    </CityEditor>}
    {!mail&&error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {loading&&<p role="status">Ανάκτηση οικονομικών στοιχείων…</p>}
    {!data&&!loading&&<button type="button" className="button button-outline" onClick={()=>{setError('');refresh();}}>Ανανέωση</button>}
    {data&&<>
      <AgreementFilters counts={data.counts} view={view} query={query} search={search} choose={choose} client={!!client}>
        <button type="button" disabled={busy} className="button button-green" onClick={()=>editAgreement(null)}>Νέα συμφωνία</button>
        {client&&<button type="button" disabled={busy} className="button button-outline" onClick={()=>editReceipt({kind:'collect'})}>Νέα είσπραξη</button>}
      </AgreementFilters>
      {form&&<AgreementForm issue={error} key={form.draft?.id??'new'} client={client??null} draft={form.draft} save={save} busy={busy} onClose={()=>setForm(null)}/>}
      {receipt&&(client||receipt.kind==='collect'&&receipt.agreement)&&<ReceiptForm key={receipt.kind==='collect'?receipt.target?.id??'new':receipt.kind+receipt.payment.id}
        action={receipt} client={client??(
          receipt.kind==='collect'&&receipt.agreement
            ? {id:receipt.agreement.client_id,name:receipt.agreement.client_name,email:receipt.agreement.recipient_email}
            : {id:'',name:'',email:null}
        )} view={receipt.kind==='allocate'&&allocation?allocation:data} save={save} busy={busy} close={()=>setReceipt(null)}/>}
      {!!data.totals.length&&<details className="agreement-totals" open={!!client}>
        <summary>Οικονομικά σύνολα {client?'πελάτη':'όλων των πελατών'} · ανεξάρτητα από τα φίλτρα</summary>
      {data.totals.map(totals=><dl className="city-statement-totals" key={totals.currency}>
        {([['Συμφωνημένα έργα',totals.agreed_cents],['Ενεργό υπόλοιπο',totals.open_cents],['Μελλοντικό υπόλοιπο',totals.future_cents],
          ['Εισπράξεις συμφωνιών και προκαταβολές',totals.collected_cents],['Διαθέσιμο πιστωτικό',totals.credit_cents]] as const).map(([label,amount])=>
          <div key={label}><dt>{label}</dt><dd>{euro(amount,totals.currency)}</dd></div>)}
      </dl>)}
      </details>}
      {loaded!==selection?<p role="status">{error?'Δεν φορτώθηκε η επιλογή.':'Αναζήτηση συμφωνιών…'}</p>:<>
      {data.matches>0?<p className="agreement-result" role="status">{data.agreements.length} από {data.matches} {data.matches===1?'συμφωνία':'συμφωνίες'}</p>:view==='pending'&&!term?null:
       <p role="status">{term?'Δεν βρέθηκαν συμφωνίες με αυτά τα κριτήρια.':archive?'Το αρχείο είναι κενό.':'Δεν υπάρχουν συμφωνίες σε αυτή την προβολή.'}</p>}
      <div className={client?'agreement-stack':'agreement-grid'}>
      {data.agreements.map(agreement=>{
        const historical=Boolean(agreement.draft_plan[0]?.receivedOn);
        const dateHeading=historical?'Ημερομηνία πληρωμής':'Λήξη';
        return <article id={'agreement-'+agreement.id} data-attention={agreement.attention||undefined} className="city-financial-agreement" key={agreement.id}>
        <AgreementHeading agreement={agreement} date={dateLabel(agreement.agreed_on)} amount={euro(agreement.total_cents,agreement.currency)} client={!!client}
          busy={busy} edit={()=>editAgreement(agreement)}
          progress={!client&&agreement.finalized_at&&!agreement.settlement&&!archive?{
            paid:euro(agreement.paid_cents,agreement.currency),
            balance:euro(String(BigInt(agreement.total_cents)-BigInt(agreement.paid_cents)),agreement.currency)
          }:undefined}/>
        <div className="city-client-actions">
        {!client && (
          <Link className="button button-outline"
            href={
              '/clients/' +
              agreement.client_id +
              '?view=projects' +
              (agreement.archived ? '&agreements=archive' : '') +
              '#agreement-' +
              agreement.id
            }
          >
            Καρτέλα πελάτη
          </Link>
        )}
        <DeleteRecord kind="agreement" id={agreement.id} version={agreement.version} disabled={busy||!!form||!!editing}
          title={agreement.client_name+' · '+agreement.title} paidCents={agreement.paid_cents} paid={euro(agreement.paid_cents,agreement.currency)}
          onDeleted={()=>{setNotice('Η συμφωνία διαγράφηκε.');setError('');setFocus('');refresh()}}/>
        {client&&<button className="button button-outline" type="button" onClick={async()=>{if(confirm(archive?'Επαναφορά της συμφωνίας;':'Απόκρυψη από τις συμφωνίες και τα υπόλοιπα; Διατηρούνται '+agreement.draft_plan.length+' δόσεις, προσφορά, έργο και ιστορικό. Δεν ακυρώνονται εξωτερικές πράξεις.'))try{await office('archive',{id:agreement.id,hide:!archive});refresh()}catch(e){setError(String(e))}}}>{archive?'Επαναφορά':'Αρχειοθέτηση'}</button>}</div>
        <details open={!!client}><summary>{agreement.settlement?'Αρχικό πλάνο':historical?'Παλιά συμφωνία · Χωρίς email':agreement.finalized_at?'Δόσεις και εισπράξεις':'Προτεινόμενες δόσεις'} · ΦΠΑ {euro(agreement.vat_cents,agreement.currency)}</summary>
        {(!agreement.finalized_at||agreement.settlement)&&(agreement.original_plan??agreement.draft_plan).map((d,i)=><p key={i}>{d.label} · {euro(d.amountCents,agreement.currency)}{d.receivedOn&&' · Πληρωμή '+dateLabel(d.receivedOn)}</p>)}
        {agreement.description&&<p>{agreement.description}</p>}
        {client&&!archive&&data.receivables.some(r=>r.id===editing&&r.agreement_id===agreement.id)&&<PendingEditor key={editing} agreement={agreement} focus={editing} rows={data.receivables.filter(r=>r.agreement_id===agreement.id)} save={save} busy={busy} close={()=>editPending('')}/>}
        {agreement.finalized_at&&!agreement.settlement?<div className="scroll-x"><table>
          <thead><tr><th>Δόση</th><th>{dateHeading}</th><th>Ποσό</th><th>Υπόλοιπο</th><th>Κατάσταση</th><th>Ενέργειες</th></tr></thead>
          <tbody>{data.receivables.filter(row=>row.agreement_id===agreement.id).map(row=><tr key={row.id}>
            <td data-label="Δόση"><b>{row.label}</b>{row.movements&&<small>{row.movements}</small>}
              {!!row.invoice_marks?.length&&<small>Παραστατικό · ΜΑΡΚ <InvoiceMarks marks={row.invoice_marks} files={files}/></small>}{row.milestone&&<small>{row.milestone}</small>}</td>
            <td data-label={dateHeading}>{dateLabel(historical?row.last_received_on??null:row.due_on)}{row.issued_on&&<small>Έναρξη {dateLabel(row.issued_on)}</small>}{row.activate_on&&!row.request_id&&<small>Παλαιά ημερομηνία · χειροκίνητα {dateLabel(row.activate_on)}</small>}</td>
            <td data-label="Ποσό">{euro(row.amount_cents,agreement.currency)}</td><td data-label="Υπόλοιπο">{euro(String(remaining(row)),agreement.currency)}</td>
            <td data-label="Κατάσταση">{row.held?'Επισφαλές · εκτός πρόβλεψης':historical&&remaining(row)>BigInt(0)?'Εκκρεμεί είσπραξη':agreementStatus(row)}{row.email_status&&<small>{emailStatus[row.email_status]}</small>}</td>
            <td data-label="Ενέργειες">{client&&!archive&&(!historical||remaining(row)>BigInt(0))&&<details className="installment-actions"><summary>Ενέργειες δόσης</summary><ActionBar>
              {row.request_id&&row.document_id&&!row.held&&remaining(row)>BigInt(0)&&
                (row.payment_url?<button className="button button-outline msg-launch" type="button"
                  disabled={busy||row.email_status==='queued'} onClick={()=>{setError('');setNotice('');setMail({row,agreement})}}>
                  {row.email_status==='queued'?'Email σε αναμονή':row.email_status==='sent'?'Επαναποστολή email':'Αποστολή email'}
                </button>:<small>Για αποστολή email χρειάζεται ενεργός σύνδεσμος πληρωμής.</small>)}
              {data.canSendSms&&row.payment_url&&row.request_id&&!row.held&&remaining(row)>BigInt(0)&&<Sms kind="payment" phone={agreement.phone} title={agreement.title+' · '+row.label} link={row.payment_url} id={row.request_id}/>}
              {row.payment_url&&remaining(row)>BigInt(0)&&<a className="button button-outline" href={row.payment_url} target="_blank" rel="noreferrer">Σύνδεσμος πληρωμής</a>}
              {data.publicLinks&&!row.held&&row.request_id&&remaining(row)>BigInt(0)&&<button type="button" className="button button-outline" disabled={busy}
                onClick={()=>void save({action:'change_link',clientId:agreement.client_id,receivableId:row.id,
                  intent:row.payment_url?'revoke':'renew'})}>{row.payment_url?'Ανάκληση συνδέσμου':'Επανέκδοση συνδέσμου'}</button>}
              {row.document_id&&<a className="button button-outline" href={'/api/city/financial/documents/'+row.document_id}>Προτιμολόγιο PDF</a>}
              {!row.held&&row.document_id&&remaining(row)>BigInt(0)&&<a className="button button-outline"
                href={'/api/city/financial/documents/'+row.document_id+'?preview=card'} target="_blank" rel="noreferrer">Δοκιμή ποσού κάρτας</a>}
              {data.testPaymentLinkRecipient&&!row.held&&row.document_id&&remaining(row)>BigInt(0)&&<button
                type="button" className="button button-outline" disabled={busy}
                title={'Αποστολή στο '+data.testPaymentLinkRecipient}
                onClick={()=>void save({documentId:row.document_id},true)}>Επαναποστολή δοκιμαστικού link</button>}
              {!historical&&!row.request_id&&row.paid_cents==='0'&&<button type="button" className="button button-outline" disabled={busy} onClick={()=>editPending(row.id)}>Ορισμός ημερομηνίας / Επεξεργασία</button>}
              {!historical&&!row.request_id&&remaining(row)>BigInt(0)&&<form onSubmit={event=>{
                event.preventDefault();
                const deliveryEmail=String(new FormData(event.currentTarget).get('deliveryEmail')).trim();
                if(confirm('Να σταλεί αίτημα για '+row.label+' · '+euro(String(remaining(row)),agreement.currency)+' στο '+deliveryEmail+';'))
                  void save({action:'activate',clientId:agreement.client_id,receivableId:row.id,deliveryEmail});
              }}>
                <label>Email για αυτή τη δόση
                  <input type="email" name="deliveryEmail" maxLength={254} required
                    defaultValue={agreement.recipient_email??agreement.client_email??client.email??''}/>
                </label>
                <button type="submit" className="button button-outline" disabled={busy}>Αποστολή πληρωμής τώρα</button>
              </form>}
              {!historical&&!row.request_id&&remaining(row)>BigInt(0)&&<button type="button" className="button button-outline" disabled={busy} onClick={()=>void save({action:'activate',noEmail:true,clientId:agreement.client_id,receivableId:row.id})}>Ενεργοποίηση χωρίς email · SMS χωριστά</button>}
              {remaining(row)>BigInt(0)&&<button className="button button-outline" type="button" disabled={busy}
                onClick={()=>editReceipt({kind:'collect',target:row,agreement})}>Είσπραξη</button>}
            </ActionBar></details>}</td>
          </tr>)}</tbody>
        </table></div>:null}</details>
      </article>})}
      </div>
      {data.more&&<button type="button" className="button button-outline" disabled={loading||busy}
        onClick={()=>{setError('');setLoading(true);setOffset(data.agreements.length);}}>Φόρτωση περισσότερων</button>}
      </>}
      {client&&data.payments.length>0&&<>
        <h3>Πρόσφατες εισπράξεις συμφωνιών και προκαταβολές</h3>
        <div className="scroll-x"><table><thead><tr><th>Ημερομηνία</th><th>Τρόπος</th><th>Ποσό</th><th>Ακατανέμητο</th><th>Παραστατικό</th><th>Ενέργειες</th></tr></thead>
          <tbody>{data.payments.map(payment=><tr key={payment.id}>
            <td data-label="Ημερομηνία">{dateLabel(payment.received_on)}</td><td data-label="Τρόπος">{payment.nexi?'Nexi':methods[payment.method]}{payment.reference&&<small>{payment.reference}</small>}</td>
            <td data-label="Ποσό">{payment.reversed_payment_id?'−':''}{euro(payment.amount_cents,payment.currency)}</td>
            <td data-label="Ακατανέμητο">{payment.reversed||payment.reversed_payment_id?'Αντιλογισμός':euro(String(credit(payment)),payment.currency)}</td>
            <td data-label="Παραστατικό"><InvoiceMarks marks={payment.invoice_marks} files={files}/></td>
            <td data-label="Ενέργειες"><ActionBar>
              {payment.document_id&&<a className="button button-outline" href={'/api/city/financial/documents/'+payment.document_id}>Απόδειξη PDF</a>}
              {payment.email_status&&<small>{emailStatus[payment.email_status]}</small>}
              {!payment.reversed&&!payment.reversed_payment_id&&<>
              {credit(payment)>BigInt(0)&&<button type="button" className="button button-outline" onClick={()=>editReceipt({kind:'allocate',payment})}>Κατανομή</button>}
              {!payment.nexi&&<>
                <button type="button" className="button button-outline" onClick={()=>editReceipt({kind:'reverse',payment})}>Αντιλογισμός</button>
                <DeleteRecord kind="payment" id={payment.id} disabled={busy}
                  title={[methods[payment.method],dateLabel(payment.received_on),euro(payment.amount_cents,payment.currency),payment.reference].filter(Boolean).join(' · ')}
                  paidCents={payment.amount_cents} paid={euro(payment.amount_cents,payment.currency)}
                  onDeleted={()=>{setReceipt(null);setNotice('Η είσπραξη διαγράφηκε.');refresh()}}/>
              </>}
              </>}
            </ActionBar></td>
          </tr>)}</tbody>
        </table></div>
      </>}
    </>}
  </div>;
}

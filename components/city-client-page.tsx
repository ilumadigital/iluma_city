'use client';
import {useLiveVersion} from './city-live';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import {DirectMessage} from './city-message-center';
import { mobile } from '@/lib/city-bulker';
import { BookingForm } from './city-lead-actions';
import { BookLead, MeetingLinks, useContactAgenda } from './city-lead-next';
import { CitySymbol } from './city-symbol';
import { eventUntil } from '@/lib/city-agenda-fields';
import { CityFinancial } from './city-financial';
import { CityProposals } from './city-proposals';
import { CitySubscriptions } from './city-subscriptions';
import { CityClientFinancialHistory } from './city-client-financial-history';
import { CityRegistryDetails } from './city-vat-lookup';
import {StatementButton,InvoiceMarks} from './city-customer-documents';
import { buildClientStatement, statementAmount, statementMoney, statementPageSize,
  type ClientStatement } from '@/lib/city-client-statement';
import { isBillableInvoice } from '@/lib/mydata-client-matches';
import type { VatLookupResult } from '@/lib/city-vat-fields';

type ContactValues={email:string|null;phone:string|null;version:number};
type ClientProfile = {
  canEditContacts:boolean;
  client:{
    id:string;version:number;
    name:string;trade_name:string|null;email:string|null;phone:string|null;city:string|null;notes:string|null;backstage_reference:string|null;
    vat_country:string|null;vat_number:string|null;billing_address:string|null;timologio_customer_code:string|null;
    registry_source:string|null;registry_data:VatLookupResult|null;
  };
  leads:{id:string;company_name:string}[];
  financeAvailable:boolean;
  agreementsAvailable:boolean;
};
type Statement=ReturnType<typeof buildClientStatement>;
type FinanceTab='documents'|'movements'|'receipts';
const tabs = {
  documents:'Εκδοθέντα παραστατικά',movements:'Όλες οι κινήσεις',receipts:'Εισπράξεις',
  proposals:'Προσφορές',projects:'Έργα και συμφωνίες',subscriptions:'Συνδρομές',renewals:'Domains και hosting',
  cityDocuments:'Έγγραφα City',details:'Στοιχεία πελάτη'
} as const;
type Tab=keyof typeof tabs;
const greekDate=(date:string)=>date.split('-').reverse().join('/');
const isCredit=(type:string)=>type==='5.1'||type==='5.2';

async function readJson<T>(url:string,signal:AbortSignal):Promise<T> {
  const reply=await fetch(url,{credentials:'same-origin',cache:'no-store',signal});
  const data=await reply.json();
  if (!reply.ok) throw new Error(data.error||'Η ανάκτηση απέτυχε.');
  return data as T;
}

function ClientContacts({profile,onSaved}:{profile:ClientProfile;onSaved:(values:ContactValues)=>void}) {
  const {client,canEditContacts}=profile;
  const [draft,setDraft]=useState<{email:string;phone:string;version:number}|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const current=draft??{email:client.email??'',phone:client.phone??'',version:client.version};
  const changed=(current.email.trim()||null)!==client.email || (current.phone.trim()||null)!==client.phone;
  const stale=draft && draft.version!==client.version;
  function edit(field:'email'|'phone',value:string){
    setDraft({...current,[field]:value});
    setError('');setNotice('');
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if (busy||!canEditContacts||!changed||stale) return;
    setBusy(true);setError('');setNotice('');
    try {
      const response=await fetch('/api/city/clients/'+client.id,{
        method:'PATCH',credentials:'same-origin',
        headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},
        body:JSON.stringify(current)
      });
      const result=await response.json();
      if (!response.ok) throw new Error(response.status===409?'Η καρτέλα άλλαξε. Άνοιξε ξανά τα στοιχεία πριν αποθηκεύσεις.':result.error);
      onSaved(result.client);
      setDraft(null);
      setNotice('Τα στοιχεία επικοινωνίας αποθηκεύτηκαν.');
    } catch (e) {
      setError(e instanceof Error?e.message:'Η αποθήκευση απέτυχε.');
    } finally {setBusy(false)}
  }
  return <form className="client-contacts" onSubmit={submit} aria-label="Στοιχεία επικοινωνίας">
    <h3>Στοιχεία επικοινωνίας</h3>
    <p>Οι αποστολές ξεκινούν με αυτά τα στοιχεία. Μπορείς να αλλάξεις τον παραλήπτη πριν στείλεις.</p>
    <div className="contact-fields">
      <label>Email
        <input type="email" autoComplete="off" maxLength={254} value={current.email}
          placeholder="name@example.gr" readOnly={!canEditContacts||busy} onChange={e=>edit('email',e.target.value)}/>
      </label>
      <label>Τηλέφωνο / Κινητό SMS
        <input type="tel" autoComplete="off" maxLength={60} value={current.phone}
          placeholder="69XXXXXXXX ή +30…" readOnly={!canEditContacts||busy} onChange={e=>edit('phone',e.target.value)}/>
      </label>
    </div>
    {current.phone.trim()&&!mobile(current.phone)&&<small>Για SMS χρειάζεται κινητό. Μπορείς να το συμπληρώσεις και κατά την αποστολή.</small>}
    {canEditContacts&&<div className="city-client-actions">
      <button className="button button-green" disabled={busy||!changed||!!stale}>{busy?'Αποθήκευση…':'Αποθήκευση στοιχείων'}</button>
      {draft&&<button className="button button-outline" disabled={busy} type="button"
        onClick={()=>{setDraft(null);setError('')}}>{stale?'Φόρτωση νέων στοιχείων':'Ακύρωση'}</button>}
      {notice&&<span role="status">{notice}</span>}
    </div>}
    {(stale||error)&&<p role="alert">{stale?'Η καρτέλα άλλαξε από άλλη συσκευή. Φόρτωσε τα νέα στοιχεία πριν συνεχίσεις.':error}</p>}
  </form>;
}

function Identity({profile,onSaved}:{profile:ClientProfile;onSaved:(values:ContactValues)=>void}) {
  const {client,leads}=profile;
  const fields=[
    ['Διακριτικός τίτλος',client.trade_name],
    ['ΑΦΜ',[client.vat_country,client.vat_number].filter(Boolean).join(' ')],
    ['Πηγή ΑΦΜ',client.registry_source==='manual'?'Χειροκίνητη καταχώριση':null],
    ['Κωδικός timologio',client.timologio_customer_code],
    ['Διεύθυνση τιμολόγησης',client.billing_address],['Πόλη',client.city],
    ['BackStage',client.backstage_reference],
    ['Συνδεδεμένα leads',leads.map(lead=>lead.company_name).join(', ')],['Σημειώσεις',client.notes]
  ];
  return <>
    <ClientContacts profile={profile} onSaved={onSaved}/>
    <dl className="registry-grid">{fields.filter(([,value])=>value).map(([label,value])=><div key={label} style={{marginBottom:10}}>
      <dt><strong>{label}</strong></dt><dd style={{margin:0,whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{value}</dd>
    </div>)}</dl>
    {client.registry_data&&<details><summary>{client.registry_source==='gemi'?'Στοιχεία ΓΕΜΗ':'Στοιχεία VIES'}</summary>
      <CityRegistryDetails result={client.registry_data}/>
    </details>}
  </>;
}

function Summary({statement}:{statement:Statement}) {
  return <>
    <dl className="city-statement-totals">
      <div><dt>Τιμολογήθηκε μετά τα πιστωτικά</dt><dd>{statementMoney(statement.billed)}</dd></div>
      <div><dt>Εισπράξεις σε τιμολόγια</dt><dd>{statementMoney(statement.received)}</dd></div>
      <div><dt>{statement.review?'Υπόλοιπο ελεγμένων τιμολογίων':'Υπόλοιπο'}</dt><dd>{statementMoney(statement.outstanding)}</dd></div>
    </dl>
    {statement.review>0&&<p role="status">Προς έλεγχο {statement.review} ΜΑΡΚ.
      {statement.excess>BigInt(0)&&' Πλεόνασμα είσπραξης '+statementMoney(statement.excess)+'.'}
    </p>}
  </>;
}

function Documents({rows,files}:{rows:Statement['documents'];files:ClientStatement['files']}) {
  return <table className="mobile-rows">
    <thead><tr><th>Έκδοση</th><th>Παραστατικό</th><th>ΜΑΡΚ</th><th>Καθαρή</th><th>ΦΠΑ</th><th>Σύνολο</th>
      <th>Συμψηφισμός</th><th>Εισπράξεις</th><th>Υπόλοιπο</th></tr></thead>
    <tbody>{rows.map(row=>{
      const {invoice}=row;
      return <tr key={row.mark}>
        <td data-label="Έκδοση">{greekDate(row.date)}</td><td data-label="Παραστατικό">{row.label}
          {isCredit(invoice.invoice_type)&&<small>Πιστωτικό</small>}
          {invoice.cancelled_by_mark&&<small>Ακυρωμένο</small>}
          {row.review&&<small>Προς έλεγχο</small>}
        </td><td data-label="ΜΑΡΚ"><InvoiceMarks marks={[row.mark]} files={files}/></td>
        <td data-label="Καθαρή">{statementMoney(statementAmount(invoice.net))}</td>
        <td data-label="ΦΠΑ">{statementMoney(statementAmount(invoice.vat))}</td>
        <td data-label="Σύνολο"><strong>{statementMoney(statementAmount(invoice.gross))}</strong></td>
        <td data-label="Συμψηφισμός">{row.credit ? statementMoney(row.credit) : '—'}</td>
        <td data-label="Εισπράξεις">{row.paid ? statementMoney(row.paid) : '—'}</td>
        <td data-label="Υπόλοιπο">{row.remaining!==null&&row.remaining<BigInt(0)?'Πλεόνασμα '+statementMoney(-row.remaining):statementMoney(row.remaining)}</td>
      </tr>;
    })}</tbody>
  </table>;
}

function Movements({rows,files}:{rows:Statement['movements'];files?:ClientStatement['files']}) {
  return <table className="mobile-rows">
    <thead><tr><th>Ημερομηνία</th><th>Κίνηση</th><th>Παραστατικό</th><th>ΜΑΡΚ</th><th>Ποσό</th><th>Κατάσταση</th></tr></thead>
    <tbody>{rows.map(row=>{
      if(row.kind==='city')return <tr key={row.category+row.id}>
        <td data-label="Ημερομηνία">{greekDate(row.date)}</td>
        <td data-label="Κίνηση">{{payment:'Είσπραξη CITY',reversal:'Αντιλογισμός',request:'Αίτημα',planned:'Προγραμματισμένη δόση'}[row.category]}</td>
        <td data-label="Παραστατικό">{row.label}</td><td data-label="ΜΑΡΚ"><InvoiceMarks marks={row.mark?row.mark.split(', '):[]} files={files}/></td>
        <td data-label="Ποσό">{statementMoney(BigInt(row.cents),row.currency)}</td>
        <td data-label="Κατάσταση">{row.remaining!==null?(row.remaining==='0'?'Εξοφλήθηκε':'Υπόλοιπο '+statementMoney(BigInt(row.remaining),row.currency))+(row.due?' · Λήξη '+greekDate(row.due):''):'Καταχωρίστηκε'}</td>
      </tr>;
      if (row.kind==='receipt') return <tr key={'receipt-'+row.id}>
        <td data-label="Ημερομηνία">{greekDate(row.date)}</td><td data-label="Κίνηση">{row.batch_id?'Κοινή είσπραξη':'Είσπραξη'}</td><td data-label="Παραστατικό">{row.label??'—'}</td>
        <td data-label="ΜΑΡΚ"><InvoiceMarks marks={[row.mark]} files={files}/></td><td data-label="Ποσό">{statementMoney(BigInt(row.cents))}</td>
        <td data-label="Κατάσταση">{row.voided?'Ακυρωμένη':row.future?'Μελλοντική ημερομηνία':!row.label?'Προς έλεγχο':'Καταχωρισμένη'}</td>
      </tr>;
      const {invoice}=row;
      return <tr key={'document-'+row.mark}>
        <td data-label="Ημερομηνία">{greekDate(row.date)}</td><td data-label="Κίνηση">{isCredit(invoice.invoice_type)?'Πιστωτικό':isBillableInvoice(invoice)?'Τιμολόγιο':'Παραστατικό'}</td>
        <td data-label="Παραστατικό">{row.label}</td><td data-label="ΜΑΡΚ"><InvoiceMarks marks={[row.mark]} files={files}/></td><td data-label="Ποσό">{statementMoney(statementAmount(invoice.gross))}</td>
        <td data-label="Κατάσταση">{invoice.cancelled_by_mark?'Ακυρωμένο':row.review?'Προς έλεγχο':'Εκδόθηκε'}</td>
      </tr>;
    })}</tbody>
  </table>;
}

function PrintStatement({profile,data,statement}:{profile:ClientProfile;data:ClientStatement;statement:Statement}) {
  const {client}=profile;
  return <section className="city-client-print" aria-label="Εκτυπώσιμη καρτέλα">
    <img alt="ILUMA Digital Agency" src="/iluma-agency.png" width={114} height={48}/>
    <p>ILUMA DIGITAL · ΑΦΜ {data.issuerVat}</p>
    <h1>Καρτέλα πελάτη</h1>
    <h2>{client.name}</h2>
    <p>ΑΦΜ {[client.vat_country,client.vat_number].filter(Boolean).join(' ')}
      {client.billing_address&&' · '+client.billing_address}</p>
    <p>Κινήσεις έως {greekDate(data.asOf)}</p>
    <Summary statement={statement}/>
    <Movements rows={statement.movements.filter(row=>row.date<=data.asOf||row.kind==='city'&&row.category==='planned').slice().reverse()}/>
    <p>Τα σύνολα αφορούν τιμολόγια myDATA. Τα αιτήματα CITY και οι προγραμματισμένες δόσεις εμφανίζονται για ενημέρωση. Οι συνδεδεμένες εισπράξεις εμφανίζονται μία φορά.</p>
  </section>;
}

const internalFinanceTabs:Tab[]=['proposals','projects','subscriptions','renewals','cityDocuments'];

export function CityClientPage({id,initialView}:{id:string;initialView?:string}) {
  const [booking,book]=useState<'Meet'|'Ραντεβού'>();
  const [bookingVersion,refreshBooking]=useState(0);
  const [channel,compose]=useState<'email'|'sms'>();
  const [profile,setProfile]=useState<ClientProfile|null>(null);
  const [data,setData]=useState<ClientStatement|null>(null);
  const [error,setError]=useState('');
  const [financeError,setFinanceError]=useState('');
  const [requestedTab,setTab]=useState<Tab>(()=>initialView&&Object.hasOwn(tabs,initialView)?initialView as Tab:'documents');
  const [limit,setLimit]=useState(statementPageSize);
  const [version,setVersion]=useState(0);

  const liveRevision=useLiveVersion('clients leads payments receipts mydata agreements subscriptions');
  useEffect(()=>{
    const controller=new AbortController();
    const base='/api/city/clients/'+encodeURIComponent(id);
    const {signal}=controller;
    setError('');setFinanceError('');
    async function load() {
      try {
        const profile=await readJson<ClientProfile>(base,signal);
        if (signal.aborted) return;
        setProfile(prev=>prev && prev.client.id===profile.client.id && prev.client.version>profile.client.version?{...profile,client:prev.client}:profile);
        if (!profile.financeAvailable) return;
        try {
          const statement=await readJson<ClientStatement>(base+'/statement',signal);
          if (!signal.aborted) setData(statement);
        } catch (error) {
          if (!signal.aborted) setFinanceError(error instanceof Error?error.message:'Η ανάκτηση κινήσεων απέτυχε.');
        }
      } catch (error) {
        if (!signal.aborted) setError(error instanceof Error?error.message:'Η ανάκτηση πελάτη απέτυχε.');
      }
    }
    void load();
    return ()=>controller.abort();
  },[liveRevision,id,version]);

  const revision=useLiveVersion('work');
  const {agenda,offline}=useContactAgenda(id,'client',!!profile?.canEditContacts,revision+':'+bookingVersion);
  const events=agenda[id];
  const now=Date.now();
  const next=events?.filter(e=>e.stage==='Ραντεβού'&&eventUntil(e)>now).sort((a,b)=>a.starts-b.starts)[0];
  const visibleTabs=Object.entries(tabs).filter(([key])=>key==='details'||(internalFinanceTabs.includes(key as Tab)
    ?profile?.agreementsAvailable:profile?.financeAvailable));
  const tab=visibleTabs.some(([key])=>key===requestedTab)?requestedTab:'details';
  const selectTab=(key:string)=>{setTab(key as Tab);setLimit(statementPageSize)};
  const statement=data?buildClientStatement(data):null;
  const financeTab:FinanceTab=tab==='movements'||tab==='receipts'?tab:'documents';
  const rows=statement?.[financeTab]??[];
  const eligibleToPrint=!!(profile?.financeAvailable&&statement&&data?.complete&&!financeError&&!error);

  return <>
    <div className="city-client-screen">
      <Link href="/clients">← Πελατολόγιο</Link>
      {error&&<p role="alert">{error} <button type="button" className="button button-outline"
        onClick={()=>setVersion(value=>value+1)}>Ανανέωση</button></p>}
      {!profile&&!error&&<p role="status">Φόρτωση πελάτη…</p>}
      {profile&&!error&&<>
        <header className="city-client-title">
          <div><h1>{profile.client.name}</h1>
            {profile.client.vat_number&&<p>ΑΦΜ {profile.client.vat_country} {profile.client.vat_number}</p>}
          </div>
          {(profile.canEditContacts||profile.financeAvailable)&&<div className="city-client-actions contact-actions">
            {profile.canEditContacts&&(['Meet','Ραντεβού'] as const).map(action=>
              <BookLead key={action} action={action} events={events} offset={0} disabled={!!booking}
                loading={!offline&&!events} open={()=>book(action)} icon={action==='Meet'?'video':'calendar-days'}/>)}
            {profile.financeAvailable&&<>
              <button className="button button-outline msg-launch" onClick={()=>compose('sms')}><CitySymbol name="chat" size={17}/>SMS</button>
              <button className="button button-outline msg-launch" onClick={()=>compose('email')}><CitySymbol name="envelope" size={17}/>Email</button>
              <Link href={'/invoices?client='+encodeURIComponent(id)} className="button button-outline">Διαχείριση εισπράξεων</Link>
              <StatementButton key={id} id={id}/>
            </>}
          </div>}
        </header>
        {next&&<MeetingLinks item={next} now={now}/>}
        {offline&&<small role="status">Η διαθεσιμότητα θα ελεγχθεί στην αποθήκευση.</small>}
        {booking&&<BookingForm target={{client:id}} action={booking} name={profile.client.name} email={profile.client.email}
          close={()=>book(undefined)} saved={()=>refreshBooking(v=>v+1)}/>}
        {channel&&<DirectMessage target={{id,source:'client',channel,name:profile.client.name,address:(channel==='sms'?profile.client.phone:profile.client.email)??''}} close={()=>compose(undefined)}/>}
        <section className="panel"><div className="panel-body">
          {visibleTabs.length>1&&<>
            <select className="contact-sections" aria-label="Ενότητα πελάτη" value={tab} onChange={e=>selectTab(e.target.value)}>
              {visibleTabs.map(([key,label])=><option key={key} value={key}>{label}</option>)}
            </select>
            <div role="group" aria-label="Προβολή καρτέλας" className="city-client-actions city-tabs contact-tabs">
              {visibleTabs.map(([key,label])=><button type="button" key={key}
                className={'button '+(tab===key?'button-green':'button-outline')} aria-pressed={tab===key}
                onClick={()=>selectTab(key)}>{label}</button>)}
            </div>
          </>}
          {tab==='proposals'&&profile.agreementsAvailable
            ?<CityProposals client={{id,name:profile.client.name,email:profile.client.email}}/>
            :tab==='projects'&&profile.agreementsAvailable
            ?<CityFinancial files={data?.files} client={{id,name:profile.client.name,email:profile.client.email}}/>
            :(tab==='subscriptions'||tab==='renewals')&&profile.agreementsAvailable
              ?<CitySubscriptions key={tab} mode={tab==='subscriptions'?'monthly':'renewals'}
                client={{id,name:profile.client.name,email:profile.client.email}}/>
            :tab==='cityDocuments'&&profile.agreementsAvailable
              ?<CityClientFinancialHistory id={id} key={tab} view="documents"/>
            :(!profile.financeAvailable||tab==='details')?<Identity profile={profile} onSaved={({email,phone,version})=>
                setProfile(old=>old&&old.client.version<=version?{...old,client:{...old.client,email,phone,version}}:old)}/>:<>
            {financeError&&<p role="alert">{financeError}</p>}
            {data?.notice&&<p role="status">{data.notice}</p>}
            {(financeError||data?.notice)&&<button type="button" className="button button-outline"
              onClick={()=>setVersion(value=>value+1)}>Ανανέωση</button>}
            {!data&&!financeError&&<p role="status">Ανάκτηση κινήσεων πελάτη…</p>}
            {statement&&<>
              <Summary statement={statement}/>
              {tab==='movements'&&<p>Τα σύνολα αφορούν τιμολόγια. Οι εισπράξεις CITY εμφανίζονται μία φορά με τα συνδεδεμένα ΜΑΡΚ. Μην αθροίζεις αιτήματα και τιμολόγια.</p>}
              <div className="scroll-x">
                {rows.length>0&&(financeTab==='documents'?<Documents files={data?.files} rows={statement.documents.slice(0,limit)}/>:
                  <Movements files={data?.files} rows={statement[financeTab].slice(0,limit)}/>)}
              </div>
              {!rows.length&&(data?.complete||financeTab==='receipts')&&<p role="status">
                {financeTab==='documents'?'Δεν βρέθηκαν εκδοθέντα παραστατικά.':'Δεν υπάρχουν καταχωρισμένες κινήσεις για την προβολή.'}
              </p>}
              {rows.length>limit&&<button type="button" className="button button-outline" style={{marginTop:12}}
                onClick={()=>setLimit(value=>value+statementPageSize)}>Φόρτωση περισσότερων</button>}
            </>}
          </>}
        </div></section>
      </>}
    </div>
    {eligibleToPrint&&profile&&data&&statement&&<PrintStatement profile={profile} data={data} statement={statement}/>}
  </>;
}

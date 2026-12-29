'use client';
import { cityTimestamp } from '@/lib/city-dates';
import {legalName,splitIdentity} from '@/lib/city-identity';
import Link from 'next/link';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { normalizeVat, viesCountries, type RegistryLookup, type VatLookupResult } from '@/lib/city-vat-fields';

export type ClientMatch = {id:string;name:string;trade_name?:string;city?:string;phone?:string;email?:string};
export type Reply = RegistryLookup & { existing?:ClientMatch; archived?:boolean; manualAvailable?:boolean; canImport?:boolean; cached: boolean; requestedAt: string; approvalId: string | null };
const manualMessage='Δεν βρέθηκε εγγραφή στο ΓΕΜΗ ούτε ενεργή εγγραφή στο VIES. Μπορείς να καταχωρίσεις τα στοιχεία χειροκίνητα.';
const regions = new Intl.DisplayNames('el', { type: 'region' });
export const resultLabel = {
  valid: 'Ενεργό για ενδοκοινοτικές συναλλαγές',
  invalid: 'Δεν βρέθηκε ενεργή εγγραφή VIES για ενδοκοινοτικές συναλλαγές',
  found: 'Βρέθηκαν εταιρικά στοιχεία',
  not_found: 'Η υπηρεσία δεν βρήκε επιχείρηση με αυτό το ΑΦΜ',
  needs_review: 'Η απάντηση του μητρώου χρειάζεται έλεγχο. Δοκίμασε ξανά σε λίγο.',
  unavailable: 'Το μητρώο δεν ολοκλήρωσε τον έλεγχο. Δοκίμασε ξανά σε λίγο.',
  pending: 'Υπάρχει ήδη έλεγχος σε εξέλιξη. Δοκίμασε ξανά σε λίγο.',
  not_configured: 'Καταχώρισε το API Key ΓΕΜΗ στις Ρυθμίσεις → Διασυνδέσεις.',
  unauthorized: 'Το ΓΕΜΗ απέρριψε το API Key. Έλεγξε τις Ρυθμίσεις.',
  rate_limited: 'Όριο αιτημάτων ΓΕΜΗ. Δοκίμασε ξανά σε ένα λεπτό.'
};

export function CityRegistryDetails({ result }: { result: VatLookupResult }) {
  const fields = [
    ['Επωνυμία', result.name ? legalName(result.name) : null], ['Διακριτικός τίτλος', result.title || splitIdentity(result.name||'').title], ['Λατινική επωνυμία', result.latinName],
    ['Αριθμός ΓΕΜΗ', result.registration], ['EUID', result.euid], ['Έδρα', result.address],
    ['Πόλη', result.city], ['Τ.Κ.', result.postcode], ['Νομική μορφή', result.legalType],
    ['Κατάσταση επιχείρησης', result.companyStatus], ['Ημερομηνία σύστασης', result.incorporatedAt?.replace(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/, '$3/$2/$1')],
    ['Κύριος ΚΑΔ', result.registeredActivity], ['Email', result.email], ['Τηλέφωνο', result.phone], ['Ιστότοπος', result.website]
  ].filter(([, value]) => value);
  return <><dl className="registry-grid">{fields.map(([label, value]) => <div key={label}>
    <dt><b>{label}</b></dt><dd>{value}</dd>
  </div>)}</dl>{result.verification==='official_api'&&<p><small>Πηγή: <a href="https://opendata.businessportal.gr/" target="_blank" rel="noreferrer">ΓΕΜΗ Open Data</a> (ODC-BY-1.0)</small></p>}{result.verification === 'publicity_copy' && result.sourceUrl &&
    <p><a href={result.sourceUrl} rel="noreferrer" target="_blank">Καρτέλα στη Δημοσιότητα ΓΕΜΗ</a>
      {' · Στοιχεία που επικόλλησε ο χρήστης'}</p>}</>;
}

export function CityVatLookup({ initialCountry, initialVat, onClose, onImported }: {
  initialCountry: string; initialVat: string;
  onClose?: () => void; onImported: (message: string) => void;
}) {
  const [country, setCountry] = useState(initialCountry === 'GR' ? 'EL' : initialCountry);
  const [provider,setProvider]=useState<'gemi'|'vies'>('gemi');
  const source=country==='EL'?provider:'vies';
  const [vat, setVat] = useState(initialVat);
  const [reply, setReply] = useState<Reply | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const section = useRef<HTMLElement>(null);
  const identity = normalizeVat(country, vat);
  useEffect(() => {
    section.current?.scrollIntoView({ block: 'nearest' });
    section.current?.focus({ preventScroll: true });
  }, []);

  function clearPreview() { setReply(null); setName(''); setError(''); }

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !identity) return;
    setBusy(true); clearPreview();
    try {
      const response = await fetch('/api/city/clients/vat-lookup', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({...identity,action:source,mode:'search'})
      });
      if (!response.ok) {
        setError('Η αναζήτηση δεν ολοκληρώθηκε.');
        return;
      }
      setReply(await response.json() as Reply);
    } catch { setError('Η σύνδεση με το CITY δεν ολοκληρώθηκε.'); }
    finally { setBusy(false); }
  }

  async function importApproved(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !reply?.approvalId) return;
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/city/clients/import-registry', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ approvalId: reply.approvalId, name })
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.code === 'POSSIBLE_DUPLICATE' ? 'Υπάρχει πιθανή διπλοεγγραφή. Έλεγξε τον υπάρχοντα πελάτη στο CITY.'
          : data.code === 'CLIENT_ARCHIVED' ? 'Υπάρχει ήδη αρχειοθετημένος πελάτης με αυτό το ΑΦΜ.'
          : data.code === 'GEMI_REGISTRATION_CONFLICT' ? 'Ο αριθμός ΓΕΜΗ διαφέρει από τον υπάρχοντα πελάτη. Απαιτείται χειροκίνητος έλεγχος.'
          : data.code === 'APPROVAL_EXPIRED' ? 'Η προεπισκόπηση έληξε. Κάνε νέα αναζήτηση.' : 'Η εισαγωγή δεν ολοκληρώθηκε.');
        return;
      }
      onImported(data.outcome === 'created' ? 'Ο πελάτης εισήχθη στο CITY.'
        : data.outcome === 'updated' ? 'Συμπληρώθηκαν στοιχεία στον υπάρχοντα πελάτη.' : 'Η εισαγωγή είχε ήδη ολοκληρωθεί.');
    } catch { setError('Η εισαγωγή δεν ολοκληρώθηκε.'); }
    finally { setBusy(false); }
  }

  return <section ref={section} tabIndex={-1} aria-label="Αναζήτηση και εισαγωγή πελάτη" style={{ marginTop: 18 }}>
    <h3>Αναζήτηση με ΑΦΜ</h3>
    <form onSubmit={search} style={{ display: 'flex', alignItems: 'end', gap: 8, flexWrap: 'wrap' }}>
      <label>Χώρα
        <select value={country} onChange={event => { setCountry(event.target.value); clearPreview(); }} disabled={busy}
          style={{ display: 'block', padding: 9 }}>
          <option value="">Επίλεξε χώρα</option>
          {viesCountries.map(code => <option key={code} value={code}>
            {code === 'XI' ? 'Βόρεια Ιρλανδία (XI)' : regions.of(code === 'EL' ? 'GR' : code)}
          </option>)}
        </select>
      </label>
      <label>ΑΦΜ
        <input value={vat} onChange={event => { setVat(event.target.value); clearPreview(); }} disabled={busy}
          inputMode={country === 'EL' ? 'numeric' : 'text'}
          maxLength={32} required style={{ display: 'block', padding: 9 }} />
      </label>
      {country==='EL'&&<label>Μητρώο<select value={provider} onChange={event=>{setProvider(event.target.value==='gemi'?'gemi':'vies');clearPreview();}} disabled={busy} style={{display:'block',padding:9}}><option value="gemi">ΓΕΜΗ</option><option value="vies">VIES</option></select></label>}
      <button className="button button-green" disabled={busy || !identity}>Αναζήτηση {source==='gemi'?'ΓΕΜΗ':'VIES'}</button>
      {onClose&&<button className="button button-outline" type="button" disabled={busy} onClick={onClose}>Κλείσιμο</button>}
    </form>
    {busy && <p role="status">Επεξεργασία…</p>}
    {error && <p role="alert">{error}</p>}
    {reply && <>
      <h4>{reply.source==='gemi'?'ΓΕΜΗ Open Data':'VIES'}</h4>
      {reply.cached&&<small>Αποθηκευμένο αποτέλεσμα · {cityTimestamp(reply.requestedAt, true)}</small>}
      <p role="status">{reply.manualAvailable?manualMessage:resultLabel[reply.result.status]}</p>
      <p>ΑΦΜ {reply.identity.country}{reply.identity.vat}</p>
      {reply.existing&&<ExistingCard client={reply.existing}/>}
      {reply.archived&&<p>Το ΑΦΜ ανήκει σε αρχειοθετημένο πελάτη.</p>}
      {reply.manualAvailable&&<ManualCreate reply={reply} onSaved={client=>{
        setReply({...reply,existing:client,manualAvailable:false});
        onImported('Ο πελάτης καταχωρίστηκε χειροκίνητα.');
      }}/>}
      <CityRegistryDetails result={reply.result} />
      {!reply.archived && reply.canImport!==false && reply.approvalId && <form onSubmit={importApproved}>
        <p>Η εισαγωγή δημιουργεί πελάτη ή συμπληρώνει κενά στοιχεία του υπάρχοντος πελάτη με το ίδιο ΑΦΜ.</p>
        {!reply.result.name && <label>Επωνυμία
          <input required value={name} onChange={event => setName(event.target.value)} maxLength={200} disabled={busy} />
        </label>}
        <button className="button button-green" disabled={busy || (!reply.result.name && !name.trim())}>Έγκριση και εισαγωγή</button>
      </form>}
    </>}
  </section>;
}

export function CityVatPage(){
 const [initial,setInitial]=useState<{country:string;vat:string}>();
 const [message,setMessage]=useState('');
 useEffect(()=>{
  const p=new URLSearchParams(location.search);
  setInitial({country:p.get('country')||'EL',vat:p.get('vat')||''});
 },[]);
 return <section className="panel"><div className="panel-body">
  {initial&&<CityVatLookup initialCountry={initial.country} initialVat={initial.vat} onImported={setMessage}/>}
  {message&&<p role="status">{message}</p>}
 </div></section>;
}

export type Approval={country:string;vat:string} & ({source:'gemi'|'vies';approvalId:string}|{source:'manual'});
export type ExistingMatch = {client:ClientMatch;identity:{country:string;vat:string}};

function ExistingCard({client}:{client:ClientMatch}){
 return <div className="vat-notice">
   <strong>Υπάρχων πελάτης · {client.name}</strong>
   <Link href={'/clients/'+client.id} target="_blank" rel="noopener noreferrer">Άνοιγμα καρτέλας ↗</Link>
 </div>;
}

export function ManualAddress(){
 return <label>Διεύθυνση τιμολόγησης<input name="billing_address" maxLength={300} autoComplete="off"/></label>;
}

export function ManualClientFields({lead}:{lead?:{company_name:string;city?:string|null;phone?:string|null;website_details?:Record<string,unknown>|null}}){
 return <>
   <div className="identity-fields">
     <label>Επωνυμία ή ονοματεπώνυμο *<input name="name" required pattern=".*\S.*" maxLength={200} defaultValue={lead?.company_name}/></label>
     <label>Διακριτικός τίτλος<input name="trade_name" maxLength={500}/></label>
     <label>Πόλη<input name="city" maxLength={120} defaultValue={lead?.city||''}/></label>
     <label>Τηλέφωνο<input name="phone" type="tel" maxLength={60} defaultValue={lead?.phone||''}/></label>
     <label>Email<input name="email" type="email" maxLength={254} defaultValue={String(lead?.website_details?.email||'')}/></label>
     <ManualAddress/>
   </div>
   <small>Το ΑΦΜ θα αποθηκευτεί με ένδειξη «Χειροκίνητη καταχώριση».</small>
 </>;
}

function ManualCreate({reply,onSaved}:{reply:Reply;onSaved:(client:ClientMatch)=>void}){
 const [open,setOpen]=useState(false),[busy,lock]=useState(false),[error,fail]=useState('');
 const key=useRef('');
 async function save(e:FormEvent<HTMLFormElement>){
   e.preventDefault();
   if(busy)return;
   const {billing_address,...fields}=Object.fromEntries(new FormData(e.currentTarget));
   lock(true);fail('');
   try{
     key.current ||= crypto.randomUUID();
     const r=await fetch('/api/city/clients',{method:'POST',
       headers:{'Content-Type':'application/json','Idempotency-Key':key.current},
       body:JSON.stringify({...fields,registry:{...reply.identity,source:'manual',address:billing_address}})});
     const data=await r.json();
     if(!r.ok)throw Error(data.error||'Η αποθήκευση απέτυχε.');
     onSaved(data);
   }catch(e){fail(e instanceof Error?e.message:'Η αποθήκευση απέτυχε.')}
   finally{lock(false)}
 }
 return open?<form className="auto-vat" onSubmit={save} onChange={()=>{key.current=''}}>
   <ManualClientFields/>
   {error&&<p role="alert">{error}</p>}
   <button className="button button-green" disabled={busy}>Αποθήκευση πελάτη</button>
 </form>:<button className="button button-outline" type="button" onClick={()=>setOpen(true)}>Χειροκίνητη καταχώριση</button>;
}
// null = incomplete or rejected. undefined = no optional VAT supplied.
export function AutomaticVat({required=false,disabled,change,onExisting,initialVat=''}:{
 initialVat?:string;
 onExisting?:(match:ExistingMatch|null)=>void;
 required?:boolean;disabled:boolean;change:(approval:Approval|null|undefined,details?:VatLookupResult)=>void
}){
 const [vat,setVat]=useState(initialVat),[country,setCountry]=useState('EL'),[provider,pick]=useState<'gemi'|'vies'>('gemi');
 const [reply,show]=useState<Reply>(),[message,notify]=useState(''),[attempt,retry]=useState(0);
 const [manual,setManual]=useState(false);
 const callback=useRef(change);
 callback.current=change;
 const match=useRef(onExisting);
 match.current=onExisting;
 const source=country==='EL'?provider:'vies';
 function invalidate(value:string){
  setManual(false);show(undefined);notify('');onExisting?.(null);change(value.trim()||required?null:undefined);
 }
 useEffect(()=>{
  if(!vat.trim())return;
  const identity=normalizeVat(country,vat);
  if(!identity){notify(country==='EL'?'Συμπλήρωσε 9 ψηφία.':'Έλεγξε τον αριθμό ΦΠΑ.');return}
  const abort=new AbortController();
  notify(country==='EL'?'Έλεγχος πελατολογίου και μητρώων…':'Έλεγχος πελατολογίου και VIES…');
  const timer=setTimeout(async()=>{
   try{
    const response=await fetch('/api/city/clients/vat-lookup',{method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({...identity,action:source,mode:'entry'}),signal:abort.signal,cache:'no-store'});
    if(!response.ok)throw Error();
    const data:Reply=await response.json();
    if(abort.signal.aborted)return;
    show(data);
    if(data.archived){notify('Το ΑΦΜ ανήκει σε αρχειοθετημένο πελάτη.');return}
    if(data.existing){
      notify('Υπάρχει ήδη καρτέλα με αυτό το ΑΦΜ.');
      match.current?.({client:data.existing,identity});return;
    }
    notify(data.manualAvailable?manualMessage:(data.source==='gemi'?'ΓΕΜΗ · ':'VIES · ')+resultLabel[data.result.status]);
    if(data.approvalId)callback.current({...identity,source:data.source,approvalId:data.approvalId},data.result);
   }catch{if(!abort.signal.aborted)notify('Δεν ολοκληρώθηκε ο έλεγχος ΑΦΜ.')}
  },500);
  return ()=>{clearTimeout(timer);abort.abort()};
 },[vat,country,source,attempt]);
 return <div className="auto-vat">
  <label>ΑΦΜ {required?'*':'(προαιρετικό)'}
   <input required={required} disabled={disabled} maxLength={32} inputMode={country==='EL'?'numeric':'text'} value={vat}
    onChange={e=>{setVat(e.target.value);invalidate(e.target.value)}}/>
  </label>
  <div className="city-client-actions">
   <label>Χώρα<select disabled={disabled} value={country} onChange={e=>{setCountry(e.target.value);invalidate(vat)}}>
    {viesCountries.map(code=><option key={code} value={code}>{regions.of(code==='EL'?'GR':code)}</option>)}
   </select></label>
   {country==='EL'&&<label>Μητρώο<select disabled={disabled} value={provider} onChange={e=>{pick(e.target.value==='gemi'?'gemi':'vies');invalidate(vat)}}>
    <option value="gemi">ΓΕΜΗ</option><option value="vies">VIES</option>
   </select></label>}
  </div>
  <small role="status">{message}</small>
  {reply?.existing&&<ExistingCard client={reply.existing}/>}
  {reply?.manualAvailable&&!manual&&<button type="button" disabled={disabled} className="button button-outline" onClick={()=>{
    setManual(true);change({...reply.identity,source:'manual'});
  }}>Χειροκίνητη καταχώριση</button>}
  {message&&!reply?.approvalId&&!reply?.manualAvailable&&!reply?.archived&&!reply?.existing&&!message.startsWith('Έλεγχος πελατολογίου')&&normalizeVat(country,vat)&&
   <button type="button" className="button button-outline" disabled={disabled} onClick={()=>{invalidate(vat);retry(n=>n+1)}}>Νέος έλεγχος</button>}
  {reply?.approvalId&&<CityRegistryDetails result={reply.result}/>}
 </div>;
}

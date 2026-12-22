'use client';
import {legalName,splitIdentity} from '@/lib/city-identity';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { normalizeVat, viesCountries, type RegistryLookup, type VatLookupResult } from '@/lib/city-vat-fields';

export type Reply = RegistryLookup & { canImport?:boolean; cached: boolean; requestedAt: string; approvalId: string | null };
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
    ['Κατάσταση επιχείρησης', result.companyStatus], ['Ημερομηνία σύστασης', result.incorporatedAt],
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
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({...identity,action:source})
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
      {reply.cached&&<small>Αποθηκευμένο αποτέλεσμα · {new Date(reply.requestedAt).toLocaleString('el-GR')}</small>}
      <p role="status">{resultLabel[reply.result.status]}</p>
      <p>ΑΦΜ {reply.identity.country}{reply.identity.vat}</p>
      <CityRegistryDetails result={reply.result} />
      {reply.canImport!==false && reply.approvalId && <form onSubmit={importApproved}>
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

export type Approval={country:string;vat:string;source:'gemi'|'vies';approvalId:string};
// null = incomplete or rejected. undefined = no optional VAT supplied.
export function AutomaticVat({required=false,disabled,change}:{
 required?:boolean;disabled:boolean;change:(approval:Approval|null|undefined,details?:VatLookupResult)=>void
}){
 const [vat,setVat]=useState(''),[country,setCountry]=useState('EL'),[provider,pick]=useState<'gemi'|'vies'>('gemi');
 const [reply,show]=useState<Reply>(),[message,notify]=useState(''),[attempt,retry]=useState(0);
 const callback=useRef(change);
 callback.current=change;
 const source=country==='EL'?provider:'vies';
 function invalidate(value:string){
  show(undefined);notify('');change(value.trim()||required?null:undefined);
 }
 useEffect(()=>{
  if(!vat.trim())return;
  const identity=normalizeVat(country,vat);
  if(!identity){notify(country==='EL'?'Συμπλήρωσε 9 ψηφία.':'Έλεγξε τον αριθμό ΦΠΑ.');return}
  const abort=new AbortController();
  notify('Έλεγχος στο μητρώο…');
  const timer=setTimeout(async()=>{
   try{
    const response=await fetch('/api/city/clients/vat-lookup',{method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({...identity,action:source}),signal:abort.signal,cache:'no-store'});
    if(!response.ok)throw Error();
    const data:Reply=await response.json();
    if(abort.signal.aborted)return;
    show(data);notify(resultLabel[data.result.status]);
    if(data.approvalId)callback.current({...identity,source,approvalId:data.approvalId},data.result);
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
  {message&&!reply?.approvalId&&message!=='Έλεγχος στο μητρώο…'&&normalizeVat(country,vat)&&
   <button type="button" className="button button-outline" disabled={disabled} onClick={()=>{invalidate(vat);retry(n=>n+1)}}>Νέος έλεγχος</button>}
  {reply?.approvalId&&<CityRegistryDetails result={reply.result}/>}
 </div>;
}

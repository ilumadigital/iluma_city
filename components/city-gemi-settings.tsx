'use client';
import { cityTimestamp } from '@/lib/city-dates';
import {useLiveVersion} from './city-live';
import { useEffect, useState, type FormEvent } from 'react';
const path='/api/city/settings/gemi';
const errors:Record<string,string>={
  INVALID_KEY:'Έλεγξε το προσωπικό API Key του ΓΕΜΗ.',
  GEMI_UNAUTHORIZED:'Το ΓΕΜΗ απέρριψε το API Key (401/403).',
  GEMI_NOT_CONFIGURED:'Καταχώρισε πρώτα το API Key.',
  GEMI_RATE_LIMITED:'Όριο 8 αιτημάτων ανά λεπτό. Δοκίμασε ξανά σε ένα λεπτό.',
  CITY_ACCESS:'Απαιτείται Owner/Admin.'
};
export function CityGemiSettings(){
  const [status,setStatus]=useState<{configured:boolean;updated_at:string|null}|null>(null);
  const [key,setKey]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState('');
  async function load(){
    const response=await fetch(path,{cache:'no-store',credentials:'same-origin'});
    if(!response.ok) throw Error('Οι ρυθμίσεις ΓΕΜΗ δεν είναι διαθέσιμες.');
    setStatus(await response.json());
  }
  const liveRevision=useLiveVersion('settings');
  useEffect(()=>{void load().catch(()=>setError('Οι ρυθμίσεις ΓΕΜΗ δεν είναι διαθέσιμες.'));},[liveRevision]);
  async function run(method:'PUT'|'POST'){
    if(busy)return;
    setBusy(true);setError('');setNotice('');
    try{
      const response=await fetch(path,{method,cache:'no-store',credentials:'same-origin',...(method==='PUT'?{headers:{'Content-Type':'application/json'},body:JSON.stringify({apiKey:key.trim()})}:{})});
      const data=await response.json();
      if(!response.ok)throw Error(errors[data.code]||'Η υπηρεσία ΓΕΜΗ δεν είναι διαθέσιμη.');
      if(method==='PUT'){setKey('');await load();setNotice('Το API Key αποθηκεύτηκε κρυπτογραφημένο. Πάτησε Έλεγχος σύνδεσης.');}
      else setNotice('Η σύνδεση με το ΓΕΜΗ ολοκληρώθηκε επιτυχώς.');
    }catch(e){setError(e instanceof Error?e.message:'Η ενέργεια απέτυχε.');}
    finally{setBusy(false);}
  }
  function save(e:FormEvent<HTMLFormElement>){e.preventDefault();void run('PUT');}
  return <section style={{marginTop:24}}>
    <h3>ΓΕΜΗ Open Data API</h3>
    <p>Μόνο ανάγνωση εταιρικών στοιχείων · Μέχρι 8 αιτήματα ανά λεπτό.</p>
    <p><strong>{status===null?'Έλεγχος ρυθμίσεων…':status.configured?'API Key αποθηκευμένο (κρυπτογραφημένο)':'Δεν έχει καταχωριστεί API Key'}</strong></p>
    {status?.updated_at&&<p><small>Ενημερώθηκε: {cityTimestamp(status.updated_at, true)}</small></p>}
    <form onSubmit={save} style={{display:'grid',gap:12,maxWidth:560}}>
      <label>{status?.configured?'Νέο API Key':'API Key'}
        <input type="password" autoComplete="new-password" maxLength={512} minLength={8} required value={key} onChange={e=>setKey(e.target.value)} style={{display:'block',width:'100%',padding:11,marginTop:5}}/>
      </label>
      <small>Χρησιμοποίησε το προσωπικό κλειδί από το email του ΓΕΜΗ. Δεν εμφανίζεται ξανά.</small>
      <button className="button button-green" disabled={busy||!status||!key.trim()}>{busy?'Επεξεργασία…':'Αποθήκευση API Key'}</button>
      <button type="button" className="button button-outline" disabled={busy||!status?.configured} onClick={()=>void run('POST')}>Έλεγχος σύνδεσης</button>
    </form>
    {notice&&<p role="status">{notice}</p>}
    {error&&<p role="alert">{error}</p>}
    <p><a href="https://opendata.businessportal.gr/techdocs/" target="_blank" rel="noreferrer">Τεκμηρίωση ΓΕΜΗ</a></p>
  </section>;
}

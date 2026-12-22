'use client';
import {useLiveVersion} from './city-live';

import {useEffect,useState,type FormEvent} from 'react';

const endpoint='/api/city/settings/gateway';
type Status={configured:boolean;updatedAt:string|null;origin:string};

export function CityGatewaySettings() {
  const [status,setStatus]=useState<Status|null>(null);
  const [apiKey,setApiKey]=useState('');
  const [apiSecret,setApiSecret]=useState('');
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);

  async function load(signal?:AbortSignal) {
    const response=await fetch(endpoint,{cache:'no-store',signal});
    const result=await response.json();
    if (!response.ok) throw new Error(result.error||'Οι ρυθμίσεις δεν φορτώθηκαν.');
    setStatus(result);
  }
  const liveRevision=useLiveVersion('settings');
  useEffect(()=>{
    const controller=new AbortController();
    void load(controller.signal).catch(issue=>{if (!controller.signal.aborted) setError(issue.message);});
    return ()=>controller.abort();
  },[liveRevision]);

  async function act(method:'PUT'|'POST') {
    if (busy) return;
    setBusy(true);setError('');setNotice('');
    try {
      const response=await fetch(endpoint,method==='PUT'?{method,headers:{'Content-Type':'application/json'},
        body:JSON.stringify({apiKey,apiSecret})}:{method});
      const result=await response.json();
      if (!response.ok) throw new Error(result.error||'Η ενέργεια δεν ολοκληρώθηκε.');
      if (method==='PUT') {
        setApiKey('');setApiSecret('');
        await load();
        setNotice('Τα στοιχεία του Gateway αποθηκεύτηκαν κρυπτογραφημένα.');
      } else {
        setNotice('Το Gateway αποδέχτηκε την υπογραφή. Ο έλεγχος δεν δημιούργησε συναλλαγή.');
      }
    } catch (issue) {setError(issue instanceof Error?issue.message:'Η ενέργεια δεν ολοκληρώθηκε.');}
    finally {setBusy(false);}
  }
  function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void act('PUT');
  }

  return <section className="city-financial">
    <h3>ILUMA Gateway · Staging</h3>
    <p>Χρησιμοποίησε το API Key και το συνοδευτικό Secret του City από το gateway.iluma.gr.</p>
    {status&&<>
      <p>{status.configured?'Υπάρχουν αποθηκευμένα στοιχεία.':'Δεν έχουν καταχωριστεί στοιχεία.'}</p>
      <form onSubmit={save} autoComplete="off">
        <fieldset disabled={busy}>
          <div className="city-financial-form">
            <label>Staging API Key<input type="password" autoComplete="off" maxLength={52} required value={apiKey} onChange={event=>setApiKey(event.target.value)}/></label>
            <label>Staging API Secret<input type="password" autoComplete="new-password" maxLength={256} required value={apiSecret} onChange={event=>setApiSecret(event.target.value)}/></label>
          </div>
          <div className="city-client-actions">
            <button type="submit" className="button button-green" disabled={!apiKey.trim()||!apiSecret.trim()}>Αποθήκευση</button>
            <button type="button" className="button button-outline" disabled={!status.configured} onClick={()=>void act('POST')}>Έλεγχος σύνδεσης</button>
          </div>
        </fieldset>
      </form>
    </>}
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
  </section>;
}

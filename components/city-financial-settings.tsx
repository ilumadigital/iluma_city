'use client';

import { useEffect, useState, type FormEvent } from 'react';

const labels = {
  issuer:'Επωνυμία',issuerDetails:'Στοιχεία εκδότη',footer:'Υποσέλιδο',legal:'Νομική επισήμανση',
  proformaTitle:'Τίτλος προτιμολογίου',proformaPrefix:'Πρόθεμα προτιμολογίου',
  receiptTitle:'Τίτλος απόδειξης',receiptPrefix:'Πρόθεμα απόδειξης'
};
type Settings = {
  configuration:Record<keyof typeof labels,string>;version:number;emailMode:'live'|'test'|'mailpit'|'disabled';portalEnabled:boolean;
};
const path = '/api/city/financial/settings';

export function CityFinancialSettings() {
  const [settings,setSettings] = useState<Settings|null>(null);
  const [error,setError] = useState('');
  const [message,setMessage] = useState('');
  const [busy,setBusy] = useState(false);

  useEffect(()=>{
    const controller = new AbortController();
    void fetch(path,{cache:'no-store',signal:controller.signal}).then(async response=>{
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setSettings(data);
    }).catch(issue=>{if (!controller.signal.aborted) setError(issue.message);});
    return ()=>controller.abort();
  },[]);

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings||busy) return;
    const button = (event.nativeEvent as SubmitEvent).submitter;
    const kind = button instanceof HTMLButtonElement ? button.value : 'save';
    const preview = kind!=='save';
    const tab = preview ? window.open('', '_blank') : null;
    if (tab) tab.opener=null;
    setError('');setMessage('');setBusy(true);
    try {
      const response = await fetch(path,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...settings.configuration,version:settings.version,intent:preview?'preview':'save',kind})});
      if (!response.ok) throw new Error((await response.json()).error);
      if (preview) {
        const url = URL.createObjectURL(await response.blob());
        if (tab) tab.location.href=url;
        else {
          const link=document.createElement('a');
          link.href=url;link.download='city-sample.pdf';link.click();
        }
        window.setTimeout(()=>URL.revokeObjectURL(url),60000);
      } else {
        const data = await response.json();
        setSettings({...settings,version:data.version});
        setMessage('Το πρότυπο αποθηκεύτηκε για τα επόμενα έγγραφα.');
      }
    } catch (issue) {
      tab?.close();
      setError(issue instanceof Error?issue.message:'Η ενέργεια απέτυχε.');
    } finally {setBusy(false);}
  }
  return <section className="city-financial">
    <h3>Πρότυπα οικονομικών εγγράφων</h3>
    {error&&<p role="alert">{error}</p>}
    {message&&<p role="status">{message}</p>}
    {settings&&<>
      <p>Αποστολή email {settings.emailMode==='live'?'ενεργή':settings.emailMode==='test'?'σε δοκιμή':settings.emailMode==='mailpit'?'στο Mailpit':'ανενεργή'}. Σύνδεσμοι αιτημάτων {settings.portalEnabled?'ενεργοί':'ανενεργοί'}.</p>
      <form onSubmit={submit}>
        <fieldset disabled={busy}><legend>Πρότυπο {settings.version||'προεπιλογής'}</legend>
          <div className="city-financial-form">{Object.entries(labels).map(([field,label])=>{
            const key = field as keyof typeof labels;
            return <label key={field}>{label}<input value={settings.configuration[key]}
              onChange={event=>setSettings({...settings,configuration:{...settings.configuration,[key]:event.target.value}})}/></label>;
          })}</div>
        </fieldset>
        <div className="city-client-actions">
          <button type="submit" className="button button-green" disabled={busy} value="save">Αποθήκευση</button>
          <button type="submit" className="button button-outline" disabled={busy} value="proforma">Δείγμα προτιμολογίου</button>
          <button type="submit" className="button button-outline" disabled={busy} value="collection_receipt">Δείγμα απόδειξης</button>
        </div>
      </form>
    </>}
  </section>;
}

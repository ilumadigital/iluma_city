'use client';
import {useCityLive} from './city-live';

import { useEffect, useState, type FormEvent } from 'react';
import type { DocumentConfiguration } from '@/lib/city-financial-documents';

const issuerLabels = {
  issuer:'Επωνυμία',issuerVat:'ΑΦΜ',issuerTaxOffice:'ΔΟΥ',issuerRegistry:'Αριθμός ΓΕΜΗ',
  issuerAddress:'Διεύθυνση',issuerCity:'Πόλη',issuerPostalCode:'Ταχυδρομικός κώδικας',issuerCountry:'Χώρα',
  issuerPhone:'Τηλέφωνο',issuerEmail:'Email εταιρείας',issuerAccountingEmail:'Email λογιστηρίου',
  issuerDetails:'Πρόσθετα στοιχεία εκδότη'
} as const;
const mailLabels={
  mailAgreementSubject:'Θέμα συμφωνίας',mailAgreement:'Έναρξη συμφωνίας και πρώτη πληρωμή',
  mailAcceptedSubject:'Θέμα αποδοχής · εσωτερικό',mailAccepted:'Αποδοχή προς ILUMA · {πελάτης} {τίτλος}',
  mailDomainSubject:'Θέμα domain',mailDomain:'Ανανέωση domain',mailHostingSubject:'Θέμα hosting',mailHosting:'Ανανέωση hosting',mailMonthlySubject:'Θέμα συνδρομής',mailMonthly:'Περιοδική χρέωση',mailGreeting:'Χαιρετισμός',mailClosing:'Κλείσιμο',mailAction:'Κουμπί πληρωμής',
  mailRequestSubject:'Θέμα προτιμολογίου',mailRequest:'Προτιμολόγιο · επόμενες πληρωμές',
  mailReminderSubject:'Θέμα υπενθύμισης',mailReminder:'Κείμενο υπενθύμισης',
  mailReceiptSubject:'Θέμα απόδειξης',mailReceipt:'Κείμενο απόδειξης'
};
const scheduleLabels={reminderTime:'Ώρα ειδοποίησης στην Αθήνα',monthlySchedule:'Ημέρες πριν την πληρωμή συνδρομής',renewalSchedule:'Ημέρες πριν την ανανέωση'};
const templateLabels = {
  footer:'Υποσέλιδο',legal:'Νομική επισήμανση',
  proformaTitle:'Τίτλος προτιμολογίου',proformaPrefix:'Πρόθεμα προτιμολογίου',
  receiptTitle:'Τίτλος απόδειξης',receiptPrefix:'Πρόθεμα απόδειξης'
};
type Settings = {
  configuration:DocumentConfiguration;version:number;emailMode:'live'|'test'|'mailpit'|'disabled';portalEnabled:boolean;
};
const path = '/api/city/financial/settings';

export function CityFinancialSettings({section,onCompany}:{section:'company'|'templates';onCompany?:()=>void}) {
  const [changed,dirty]=useState(false);
  const [remote,refresh]=useState(0);
  useCityLive('settings',()=>{if(!changed)refresh(n=>n+1)});
  const [sample,setSample]=useState<{subject:string;text:string;html:string}|null>(null);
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
  },[remote]);

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings||busy) return;
    const button = (event.nativeEvent as SubmitEvent).submitter;
    const kind = button instanceof HTMLButtonElement ? button.value : 'save';
    const preview = kind!=='save';
    setSample(null);
    const tab = preview&&!kind.startsWith('mail') ? window.open('', '_blank') : null;
    if (tab) tab.opener=null;
    setError('');setMessage('');setBusy(true);
    try {
      const response = await fetch(path,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...settings.configuration,version:settings.version,intent:preview?'preview':'save',kind})});
      if (!response.ok) throw new Error((await response.json()).error);
      if(kind.startsWith('mail')){setSample(await response.json());return}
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
        dirty(false);setSettings({...settings,configuration:data.configuration,version:data.version});
        setMessage(section==='company'
          ?'Τα στοιχεία εκδότη αποθηκεύτηκαν για τα επόμενα έγγραφα.'
          :'Το πρότυπο αποθηκεύτηκε για τα επόμενα έγγραφα.');
      }
    } catch (issue) {
      tab?.close();
      setError(issue instanceof Error?issue.message:'Η ενέργεια απέτυχε.');
    } finally {setBusy(false);}
  }
  function fields(labels:Partial<Record<keyof DocumentConfiguration,string>>) {
    return Object.entries(labels).map(([field,label])=>{
      const key=field as keyof DocumentConfiguration;
      const value=settings?.configuration[key]??'';
      const onChange=(changed:string)=>{setSample(null);setSettings(current=>current?
        {...current,configuration:{...current.configuration,[key]:changed}}:current)};
      return <label key={field}>{label}{['mailAgreement','mailAccepted','mailDomain','mailHosting','mailMonthly','issuerDetails','mailRequest','mailReminder','mailReceipt','mailClosing'].includes(key)
        ?<textarea rows={3} maxLength={600} value={value} onChange={event=>onChange(event.target.value)}/>
        :<input type={key==='reminderTime'?'time':key==='issuerEmail'||key==='issuerAccountingEmail'?'email':key==='issuerPhone'?'tel':'text'}
          inputMode={key==='issuerRegistry'?'numeric':undefined} value={value}
          required={key==='issuer'} onChange={event=>onChange(event.target.value)}/>}</label>;
    });
  }
  return <section className="city-financial">
    <h3>{section==='company'?'Στοιχεία εταιρείας':'Πρότυπα οικονομικών εγγράφων'}</h3>
    {error&&<p role="alert">{error}</p>}
    {message&&<p role="status">{message}</p>}
    {settings&&<>
      {section==='templates'&&<>
        <p>Αποστολή email {settings.emailMode==='live'?'ενεργή':settings.emailMode==='test'?'σε δοκιμή':settings.emailMode==='mailpit'?'στο Mailpit':'ανενεργή'}. Σύνδεσμοι αιτημάτων {settings.portalEnabled?'ενεργοί':'ανενεργοί'}.</p>
        <p>Εκδότης <strong>{settings.configuration.issuer}</strong>{settings.configuration.issuerVat&&' · ΑΦΜ '+settings.configuration.issuerVat}</p>
        <button type="button" className="button button-outline" onClick={onCompany}>Επεξεργασία στοιχείων εταιρείας</button>
      </>}
      <form onChange={()=>dirty(true)} onSubmit={submit}>
        {section==='company'?<fieldset disabled={busy}><legend>Στοιχεία εκδότη</legend>
          <div className="city-financial-form">{fields(issuerLabels)}</div>
        </fieldset>:<fieldset disabled={busy}><legend>Πρότυπο {settings.version||'προεπιλογής'}</legend>
          <div className="city-financial-form">{fields(templateLabels)}</div>
        </fieldset>}
        {section==='templates'&&<>
          <fieldset disabled={busy}><legend>Κείμενα email</legend>
            <p>Η πρώτη πληρωμή χρησιμοποιεί το κείμενο συμφωνίας και οι επόμενες το κείμενο προτιμολογίου. Ο αριθμός εγγράφου προστίθεται στο θέμα των οικονομικών εγγράφων. Κενά πεδία χρησιμοποιούν το αρχικό κείμενο. Το ειδικό κείμενο υπηρεσίας ισχύει για την πρώτη ειδοποίηση και τις υπενθυμίσεις νέων εγγράφων.</p>
            <div className="city-financial-form">{fields(mailLabels)}</div>
            <div className="city-client-actions">
              <button className="button button-outline" value="mailAgreement">Δείγμα συμφωνίας</button>
              <button className="button button-outline" value="mailRequest">Δείγμα προτιμολογίου</button>
              <button className="button button-outline" value="mailReminder">Δείγμα υπενθύμισης</button>
              <button className="button button-outline" value="mailReceipt">Δείγμα απόδειξης</button>
              <button className="button button-outline" value="mailDomain">Δείγμα domain</button>
              <button className="button button-outline" value="mailHosting">Δείγμα hosting</button>
              <button className="button button-outline" value="mailMonthly">Δείγμα συνδρομής</button>
            </div>
            {sample&&<div role="status"><h4>{sample.subject}</h4><iframe title="Δείγμα email" sandbox="" style={{width:'100%',height:520,border:0}} srcDoc={sample.html}/><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{sample.text}</p></div>}
          </fieldset>
          <fieldset disabled={busy}><legend>Προγραμματισμός ειδοποιήσεων</legend>
            <p>Οι ημέρες προτείνονται σε νέες υπηρεσίες. Η ώρα εφαρμόζεται σε νέους κύκλους. Δώσε έως 10 τιμές από 0 έως 90, χωρισμένες με κόμμα.</p>
            <div className="city-financial-form">{fields(scheduleLabels)}</div>
          </fieldset>
        </>}
        <div className="city-client-actions">
          <button type="submit" className="button button-green" disabled={busy} value="save">Αποθήκευση</button>
          <button type="submit" className="button button-outline" disabled={busy} value="proforma">Δείγμα προτιμολογίου</button>
          <button type="submit" className="button button-outline" disabled={busy} value="collection_receipt">Δείγμα απόδειξης</button>
        </div>
      </form>
    </>}
  </section>;
}

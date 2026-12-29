'use client';
import { cityTimestamp } from '@/lib/city-dates';
import {useCityLive} from './city-live';

import {PushTemplates} from './city-push-templates';
import {PushSettings} from './city-push-settings';
import {CalendarSettings} from './city-calendar-settings';
import {OfficeSettings} from './city-office';
import {CityAdmin,CitySessions} from './city-admin';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CityGatewaySettings } from './city-gateway-settings';
import { CityBankAccounts } from './city-bank';
import { CityFinancialSettings } from './city-financial-settings';
import { CityFinancialHealth } from './city-financial-health';
import { CityGemiSettings } from './city-gemi-settings';
import { CityMydataIssuerSetting } from './city-mydata-issuer-setting';

type Section = 'office'|'gateway'|'bank'|'documents'|'mydata'|'company'|'team'|'security'|'integrations'|'notifications'|'push-templates'|'automation'|'data';
type Status = {
  configured:boolean; updated_at:string|null; external_access:string; issuer_vat:string|null;
  local_invoice_import_enabled:boolean;aade_writes_enabled:boolean;
};
const sections:{id:Section;icon:string;label:string;description:string;active:boolean}[]=[
  {id:'mydata',icon:'▤',label:'ΑΑΔΕ myDATA',description:'API credentials και ανάγνωση τιμολογίων',active:true},
  {id:'documents',icon:'▤',label:'Πρότυπα εγγράφων',description:'Προτιμολόγια και αποδείξεις είσπραξης',active:true},
  {id:'gateway',icon:'↔',label:'ILUMA Gateway',description:'Staging API Key και έλεγχος σύνδεσης',active:true},
  {id:'bank',icon:'▣',label:'Τραπεζικοί λογαριασμοί',description:'Οδηγίες τραπεζικής μεταφοράς',active:true},
  {id:'company',icon:'▣',label:'Εταιρεία',description:'Στοιχεία εκδότη, έδρα και επικοινωνία',active:true},
  {id:'office',icon:'✉',label:'Προσφορές και SMS',description:'Πρότυπο email και Bulker',active:true},
  {id:'team',icon:'◉',label:'Ομάδα και πρόσβαση',description:'Μέλη, προσκλήσεις, ρόλοι και ενημερώσεις',active:true},
  {id:'security',icon:'◇',label:'Ασφάλεια',description:'2FA, πρόσβαση, συνεδρίες',active:true},
  {id:'integrations',icon:'↔',label:'Διασυνδέσεις',description:'BackStage, API και υπηρεσίες',active:true},
  {id:'notifications',icon:'◎',label:'Ειδοποιήσεις',description:'Ενεργοποίηση, εγκατάσταση και πρότυπα email',active:true},
  {id:'push-templates',icon:'◈',label:'Push Notifications',description:'Τίτλος και κείμενο ανά περίπτωση',active:true},
  {id:'automation',icon:'↻',label:'Οικονομικοί αυτοματισμοί',description:'Ρύθμιση worker και κατάσταση ουράς email',active:true},
  {id:'data',icon:'▦',label:'Δεδομένα',description:'Εξαγωγή επαφών και εισαγωγές',active:true}
];

export function CitySettings() {
  const [active,setActive]=useState<Section>('mydata');
  const [pushDirty, setPushDirty] = useState(false);
  function openSection(id: Section) {
    if (active !== id && pushDirty && !window.confirm('Να αφήσεις τις αλλαγές χωρίς αποθήκευση;')) return;
    if (active !== id) setPushDirty(false);
    setActive(id);
    setError('');
    setNotice('');
  }
  useEffect(() => {
    if (active !== 'push-templates') return;
    const frame = requestAnimationFrame(() => {
      const editor = document.querySelector('.push-editor');
      if (editor && (editor.getBoundingClientRect().top < 70 || window.matchMedia('(max-width: 1000px)').matches))
        editor.scrollIntoView({block:'start'});
    });
    return () => cancelAnimationFrame(frame);
  }, [active]);
  useEffect(()=>{
    const params=new URLSearchParams(location.search);
    if(params.has('calendar'))setActive('integrations');
    if(params.has('push'))setActive(params.get('push')==='templates'?'push-templates':'notifications');
    if(params.has('office'))setActive('office');
  },[]);
  const [status,setStatus]=useState<Status|null>(null);
  const [username,setUsername]=useState('');
  const [subscriptionKey,setSubscriptionKey]=useState('');
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');

  const fetchStatus=useCallback(async () => {
    try {
      const response=await fetch('/api/city/settings/mydata',
        {method:'GET',credentials:'same-origin',cache:'no-store'});
      const data=await response.json() as Status & {error?:string};
      if (!response.ok)
        throw new Error(response.status===403
          ? 'Μόνο ο Owner/Admin με 2FA μπορεί να δει τις ρυθμίσεις διασύνδεσης.'
          :data.error||'Οι ρυθμίσεις δεν είναι προσωρινά διαθέσιμες.');
      setStatus(data);setError('');
    } catch (caught) {
      setError(caught instanceof Error?caught.message:'Αδυναμία φόρτωσης');
    } finally {setLoading(false);}
  },[]);
  useCityLive('settings',fetchStatus);
  useEffect(()=>{void fetchStatus();},[fetchStatus]);

  async function saveMydata(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !username.trim() || !subscriptionKey) return;
    setSaving(true);setError('');setNotice('');
    try {
      const response=await fetch('/api/city/settings/mydata',{
        method:'PUT',credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({username:username.trim(),subscriptionKey})
      });
      const responseBody=await response.json() as {saved?:boolean;error?:string};
      if (!response.ok || !responseBody.saved)
        throw new Error(response.status===403
          ?'Δεν έχεις δικαίωμα επεξεργασίας αυτής της διασύνδεσης.'
          :responseBody.error||'Η αποθήκευση απέτυχε.');
      // Clear secret fields from the form as soon as the server confirms.
      setUsername('');setSubscriptionKey('');
      await fetchStatus();
      setNotice('Τα API credentials αποθηκεύτηκαν κρυπτογραφημένα στο ILUMA CRM. Δεν έγινε καμία αποστολή στην ΑΑΔΕ.');
    } catch (caught) {
      setError(caught instanceof Error?caught.message:'Σφάλμα αποθήκευσης');
    } finally {setSaving(false);}
  }

  const item=sections.find(section=>section.id===active)!;

  return <section className="panel">
    <header>
      <h2>Ρυθμίσεις ILUMA CRM</h2>
      <p>Κεντρικό σημείο παραμετροποίησης της πλατφόρμας και των συνδεδεμένων υπηρεσιών.</p>
    </header>
    <div className="panel-body">
      <div className="settings-layout">
        <div style={{display:'grid',gap:8,alignContent:'start'}}>
          {sections.map(section=><button
            key={section.id} data-section={section.id} type="button" onClick={()=>openSection(section.id)}
            aria-current={active===section.id?'page':undefined}
            style={{
              textAlign:'left',display:'flex',gap:14,alignItems:'flex-start',
              border:active===section.id?'1px solid #679f8c':'1px solid rgba(135,135,135,0.22)',
              background:active===section.id?'rgba(75,180,136,0.08)':'transparent',
              padding:'12px 14px',borderRadius:10,cursor:'pointer',color:'inherit'
            }}>
            <span style={{fontSize:21,width:24,flexShrink:0}} aria-hidden="true">{section.icon}</span>
            <span style={{display:'grid',gap:3}}>
              <b>{section.label}</b>
              <small style={{opacity:.75}}>{section.description}</small>
              {!section.active&&<small style={{opacity:.6}}>Προγραμματισμένο</small>}
            </span>
          </button>)}

        </div>

        <div style={{minWidth:0}}>
          {active==='mydata'&&<>
            <h3>ΑΑΔΕ myDATA / timologio</h3>
            <p>Σύνδεση για ανάγνωση παραστατικών μέσω του επίσημου REST API της ΑΑΔΕ.</p>
            <div style={{display:'flex',gap:8,flexWrap:'wrap',margin:'16px 0'}}>
              <span className="badge badge-green">Μόνο ανάγνωση από ΑΑΔΕ</span>
              <span className="badge">Καμία αποστολή / ακύρωση</span>
              <Link href="/invoices" className="badge">Πρόγραμμα αυτόματης ανάγνωσης</Link>
            </div>

            <div style={{
              padding:16,borderRadius:10,marginBottom:20,
              border:'1px solid rgba(135,135,135,.2)'
            }}>
              <p style={{margin:0}}>
                <strong>Κατάσταση credentials: </strong>
                {loading?'Έλεγχος…':status?.configured?'Αποθηκευμένα (κρυπτογραφημένα)':'Δεν έχουν καταχωριστεί'}
              </p>
              {status?.updated_at&&
                <small>Τελευταία ενημέρωση: {cityTimestamp(status.updated_at, true)}</small>}
              <small style={{display:'block',marginTop:8}}>
                Το Subscription Key δεν εμφανίζεται ποτέ ξανά. Για αλλαγή καταχώρισε και τα δύο πεδία εκ νέου.
              </small>
            </div>
            {status?.configured&&<div style={{marginBottom:20}}>
              <CityMydataIssuerSetting initialVat={status.issuer_vat??''} onSaved={vat=>{
                setStatus({...status,issuer_vat:vat});
                setNotice('Το ΑΦΜ εκδότη αποθηκεύτηκε για το Invoices · myDATA.');
              }}/>
            </div>}
            <form onSubmit={event=>void saveMydata(event)}
              style={{display:'grid',gap:13,maxWidth:560}}>
              <h3>{status?.configured?'Αντικατάσταση API credentials':'Σύνδεση myDATA REST API'}</h3>
              <label>API Username
                <input required value={username}
                  autoComplete="off" maxLength={180}
                  onChange={event=>setUsername(event.target.value)}
                  placeholder="Username από την εγγραφή στο myDATA REST API"
                  style={{display:'block',width:'100%',padding:11,marginTop:5}}
                />
              </label>
              <label>Subscription Key
                <input required type="password" value={subscriptionKey}
                  autoComplete="new-password" maxLength={512}
                  onChange={event=>setSubscriptionKey(event.target.value)}
                  placeholder="Επικόλλησε εδώ το myDATA Subscription Key"
                  style={{display:'block',width:'100%',padding:11,marginTop:5}}
                />
              </label>
              <p style={{fontSize:13,opacity:.8,margin:0}}>
                Χρησιμοποίησε το <b>myDATA API Username και Subscription Key</b>,
                όχι TAXISnet, ΓΕΜΗ ή φιλικούς κωδικούς timologio.
                Η αποθήκευση γίνεται μόνο στη βάση του ILUMA CRM, με κρυπτογράφηση.
              </p>
              <button type="submit" className="button button-green"
                disabled={saving||loading||!username.trim()||!subscriptionKey}>
                {saving?'Αποθήκευση…':'Αποθήκευση ρυθμίσεων myDATA'}
              </button>
              {status?.configured&&
                <Link href="/invoices" className="button button-outline">
                  Προβολή τιμολογίων (read-only)
                </Link>}
            </form>
            {notice&&<p role="status">{notice}</p>}
            {error&&<p role="alert">{error}</p>}
          </>}

          {active==='office'&&<OfficeSettings/>}
          {active==='security'&&<>
            <h3>Ασφάλεια λογαριασμού</h3>
            <p>Η πρόσβαση στα εταιρικά δεδομένα προστατεύεται με Better Auth και 2FA.</p>
            <Link href="/security" className="button button-outline">
              Διαχείριση 2FA
            </Link>
            <CitySessions/>
          </>}
          {['data','team','integrations'].includes(active)&&<CityAdmin mode={active} key={active}/>}
          {active==='integrations'&&<><CalendarSettings/><CityGemiSettings/></>}
          {active==='notifications'&&<PushSettings/>}
          {active==='push-templates'&&<PushTemplates onDirty={setPushDirty}/>}
          {active==='notifications'&&<CityFinancialSettings section="templates" onCompany={()=>setActive('company')}/>}
          {(active==='documents'||active==='company')&&<CityFinancialSettings key={active}
            section={active==='company'?'company':'templates'} onCompany={()=>setActive('company')}/>}
          {active==='bank'&&<CityBankAccounts/>}
          {active==='gateway'&&<CityGatewaySettings/>}
          {active==='automation'&&<CityFinancialHealth/>}
          {!item.active&&<>
            <h3>{item.label}</h3>
            <p>{item.description}</p>
            <div style={{border:'1px dashed rgba(135,135,135,.4)',borderRadius:10,padding:24}}>
              <b>Προγραμματισμένη ενότητα</b>
              <p>Οι παραμετροποιήσεις αυτής της ενότητας θα ενεργοποιηθούν
                όταν ολοκληρωθούν οι αντίστοιχες λειτουργίες. Δεν εμφανίζουμε
                πλασματικά δεδομένα ή κουμπιά που δεν αποθηκεύουν.</p>
            </div>
          </>}
        </div>
      </div>
    </div>
  </section>;
}

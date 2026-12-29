'use client';
import { cityTimestamp } from '@/lib/city-dates';
import { CityDateInput } from './city-date-input';
import {DirectMessage} from './city-message-center';
import {missedChannel} from '@/lib/city-message-fields';
import {noteAction,nextCall} from '@/lib/city-note-actions';
import {athensDay} from '@/lib/city-live-fields';
import {LeadNotes,LeadNoteEditor,type LeadHistory} from './city-lead-notes';
import {CitySymbol} from './city-symbol';
import {CityEditor} from './city-editor';

import {LeadHeader,useLeadAgenda,BookLead} from './city-lead-next';
import {noteVat} from '@/lib/city-lead-next';
import {AddLeadContact,LeadContact} from './city-lead-contact';
import {leadCall} from '@/lib/city-lead-contact';
import {LeadInvitation} from './city-lead-invitation';
import {LeadCsv} from './city-lead-csv';
import Link from 'next/link';
import {DeleteLead,LeadActionForm,type LeadAction} from './city-lead-actions';
import {leadNames as names} from '@/lib/city-live-fields';
import {useCityLive} from './city-live';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

type Lead = LeadHistory & {
  call_started_at:string|null;has_meeting:boolean;
  last_contact:string|null;
  id: string; company_name: string; city: string | null;
  email?:string|null;phone: string | null; source: string | null;
  status: 'to_call' | 'retry' | 'booked' | 'qualified' | 'lost';
  created_at: string; version: number;
  client_id?:string|null;
  website_details?: Record<string,unknown> | null;
};
type Payload = { canMessage:boolean;canReadCalendar:boolean;now:number; total:number;to_call:number;retry:number;booked:number; organization_id: string; more:boolean;leads: Lead[] };
type FormState = { company_name: string; city: string;email:string; phone: string; source: string; note: string };
const initial: FormState = { company_name: '', city: '',email:'', phone: '', source: 'manual', note: '' };
const websiteLabels = {
  fullName:'Επαφή',email:'Email',website:'Ιστότοπος',service:'Υπηρεσία',budget:'Ενδεικτικός προϋπολογισμός',
  projectDescription:'Περιγραφή έργου',message:'Μήνυμα',landingPage:'Σελίδα εισόδου',referrer:'Παραπομπή',
  utmSource:'UTM source',utmMedium:'UTM medium',utmCampaign:'UTM campaign',utmContent:'UTM content',utmTerm:'UTM term',
  submittedAt:'Ημερομηνία υποβολής',privacyVersion:'Έκδοση ενημέρωσης ιδιωτικότητας'
};

function WebsiteLeadDetails({details}:{details:Record<string,unknown>}) {
  return <details>
    <summary>Στοιχεία φόρμας</summary>
    <dl>{Object.entries(websiteLabels).map(([field,label])=>{
      const value=details[field];
      return typeof value==='string'&&value ? <div key={field}>
        <dt><strong>{label}</strong></dt><dd style={{margin:0,whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{field==='submittedAt'?cityTimestamp(value, true):value}</dd>
      </div>:null;
    })}</dl>
  </details>;
}

function LeadPhone({lead}:{lead:Lead}) {
  if (!lead.phone) return <>—</>;
  const call = lead.status === 'retry' ? leadCall(lead.phone) : {kind:'tel', href:'tel:'+lead.phone};
  return call ? <a href={call.href} target={call.kind==='whatsapp'?'_blank':undefined}
    rel="noopener noreferrer">{lead.phone}</a> : <>{lead.phone}</>;
}

export function CityLeads() {
  const [messageLead,compose]=useState<Lead>();
  const [when,choose]=useState(()=>nextCall(athensDay(new Date())));
  const [focus,showLead]=useState('');
  const [query,filter]=useState(''),[status,select]=useState('active'),[offset,page]=useState(0),[more,setMore]=useState(false);
  const [counts,setCounts]=useState<Payload>();
  const request=useRef(0);
  useEffect(()=>{const p=new URLSearchParams(location.search); const find=p.get('find');showLead(p.get('focus')||'');if(find){select('');filter(find)}},[]);
  const [items, setItems] = useState<Lead[]>([]);
  const {agenda,offline}=useLeadAgenda(items,!!counts?.canReadCalendar);
  const [form, setForm] = useState<FormState>(initial);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [changing, setChanging] = useState<string | null>(null);
  const [modal,open]=useState<{action:LeadAction;lead:Lead}>();
  const [editor,editNote]=useState<{lead:Lead;schedule:boolean}>();
  const [deleting,confirmDelete]=useState<Lead>();
  const skew=useRef(0);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState('');
  const retryKey = useRef<string | null>(null);

  const load = useCallback(async () => {
    const current=++request.current;
    setError('');
    try {
      const response = await fetch('/api/city/leads?'+new URLSearchParams({q:focus||query,status,offset:String(offset)}), { cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) throw new Error(response.status === 503
        ? 'Το CRM δεν έχει ενεργοποιηθεί ακόμη.' : response.status === 403
        ? 'Δεν έχεις πρόσβαση στο πελατολόγιο.' : 'Δεν ήταν δυνατή η φόρτωση των Leads.');
      const data = await response.json() as Payload;
      if(current===request.current){
       if(offset&&offset>=data.total){page(Math.floor(Math.max(0,data.total-1)/100)*100);return}
       skew.current=data.now-Date.now();setCounts(data);setItems(data.leads);setMore(data.more)
      }
    } catch (caught) {
      if(current===request.current){
       setError(caught instanceof Error ? caught.message : 'Σφάλμα φόρτωσης');
      }
    } finally { if(current===request.current)setLoading(false); }
  }, [query,status,offset,focus]);

  useEffect(() => { const timer=setTimeout(()=>void load(),220);return ()=>clearTimeout(timer); }, [load]);

  useCityLive("leads day work settings",load);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form.company_name.trim() || saving) return;
    setSaving(true); setError(''); setSaved('');
    try {
      const key = retryKey.current || crypto.randomUUID();
      retryKey.current = key;
      const response = await fetch('/api/city/leads', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({
          company_name: form.company_name.trim(),
          city: form.city.trim() || null,
          phone: form.phone.trim() || null,email:form.email.trim()||null,when,
          source: form.source.trim() || null, note:form.note.trim()||null
        })
      });
      if (!response.ok) throw new Error(response.status === 403
        ? 'Δεν επιτρέπεται η καταχώριση.' : response.status === 503
        ? 'Το CRM δεν είναι διαθέσιμο.' : 'Η καταχώριση απέτυχε.');
      retryKey.current = null;
      const command=noteAction(form.note).command;
      setSaved(command==='bl'?'Το lead αποκλείστηκε και διαγράφηκε.':command==='ni'?'Το lead μεταφέρθηκε στα Άκυρα.':'Το lead αποθηκεύτηκε.');
      if(command==='na'&&counts?.canMessage&&missedChannel(form.phone)==='email')compose({...await response.json(),email:form.email});
      setEditing(false); setForm(initial);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Σφάλμα αποθήκευσης');
    } finally { setSaving(false); }
  }

  async function changeStatus(lead: Lead, status: Lead['status']) {
    if (changing) return;
    if (status === 'booked') return editNote({lead,schedule:true});
    if (status === lead.status) return;
    setChanging(lead.id); setError(''); setSaved('');
    try {
      const response = await fetch('/api/city/leads/' + encodeURIComponent(lead.id), {
        method: 'PATCH', credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID()
        },
        body: JSON.stringify({ status, expected_status: lead.status, version:lead.version })
      });
      if (!response.ok) {
        if (response.status === 409) {
          await load();
          throw new Error('Η κατάσταση έχει ήδη αλλάξει. Η λίστα ανανεώθηκε.');
        }
        throw new Error(response.status === 403
          ? 'Δεν έχεις δικαίωμα αλλαγής κατάστασης.'
          : 'Η αλλαγή κατάστασης απέτυχε.');
      }
      await load();
      setSaved('Η κατάσταση αποθηκεύτηκε στη βάση.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Σφάλμα αποθήκευσης');
    } finally { setChanging(null); }
  }

  return <>
    <div className="metrics three lead-summary">
      <div className="metric"><span className="eyebrow">LEADS</span><strong>{counts?.total??"—"}</strong><small>Σε όλες τις σελίδες της επιλογής</small></div>
      <div className="metric"><span className="eyebrow">ΝΕΟ</span><strong>{counts?.to_call??"—"}</strong></div>
      <div className="metric"><span className="eyebrow">Contacted</span><strong>{counts?.retry??"—"}</strong></div>
    </div>
    <section className="panel">
      <header><h2>Επαφές πωλήσεων</h2><p>Πρώτη ανταπόκριση εντός 24 ωρών από την καταχώριση ή την επιστροφή του lead.</p></header>
      <div className="panel-body">
        <div className="city-client-actions">
        {focus&&<button type="button" className="button button-outline" onClick={()=>{showLead('');history.replaceState(null,'','/leads')}}>Επανάκληση · Εμφάνιση όλων ×</button>}
        <input aria-label="Αναζήτηση lead"  placeholder="Όνομα, πόλη, πηγή, τηλέφωνο" value={query} onChange={e=>{showLead('');filter(e.target.value);page(0)}}/>
        <select aria-label="Φίλτρο κατάστασης" value={status} onChange={e=>{select(e.target.value);page(0)}}><option value="active">ΝΕΟ και Contacted</option><option value="">Όλες οι καταστάσεις</option>{Object.entries(names).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select>
        {(offset>0||more)&&<><button className="button button-outline" disabled={!offset||loading} onClick={()=>page(offset-100)}>Προηγούμενα</button>
        <span>Σελίδα {offset/100+1} από {Math.max(1,Math.ceil((counts?.total||0)/100))}</span><button className="button button-outline" disabled={!more||loading} onClick={()=>page(offset+100)}>Επόμενα</button></>}</div>
        <div className="lead-tools"><LeadCsv reload={load}/>
        <button className="button button-green" type="button" data-new-record onClick={() => {setError('');setEditing(true)}}>{editing ? 'Ακύρωση' : '+ Νέο Lead'}</button>
        <LeadInvitation canShorten={!!counts?.canMessage}/></div>
        {editing && <CityEditor title="Νέο Lead" busy={saving} error={error} dismiss={()=>setEditing(false)}>
        <form onSubmit={submit}>
          <label>Επιχείρηση *<input required maxLength={200} value={form.company_name} onChange={e => { retryKey.current=null;setForm(f=>({...f, company_name:e.target.value})); }} placeholder="Επωνυμία επιχείρησης" /></label>
          <label>Πόλη<input maxLength={120} value={form.city} onChange={e => { retryKey.current=null;setForm(f=>({...f,city:e.target.value})); }} /></label>
          <label>Τηλέφωνο<input maxLength={60} value={form.phone} onChange={e => { retryKey.current=null;setForm(f=>({...f,phone:e.target.value})); }} /></label>
          <label>Email<input type="email" maxLength={254} value={form.email} onChange={e=>{retryKey.current=null;setForm(f=>({...f,email:e.target.value}))}}/></label>
          <label>Πηγή<input maxLength={120} value={form.source} onChange={e => { retryKey.current=null;setForm(f=>({...f,source:e.target.value})); }} /></label>
          <label>Πρώτη σημείωση<textarea rows={3} maxLength={3000} placeholder="Πρώτο audit, ανάγκες, επόμενα βήματα…" value={form.note} onChange={e=>{retryKey.current=null;setForm(f=>({...f,note:e.target.value}))}}/></label>
          {noteAction(form.note).command==='na'&&<label>Επανάκληση · ώρα Αθήνας<CityDateInput withTime required value={when} onValueChange={iso => choose(iso)}/></label>}
          {noteAction(form.note).command==='bl'&&<p role="alert">Η αποθήκευση αποκλείει και διαγράφει αυτό το lead.</p>}
          <button className="button button-green" type="submit" disabled={saving}>{saving?'Αποθήκευση…':'Αποθήκευση Lead'}</button>
        </form></CityEditor>}
        {saved && <p role="status">{saved}</p>}
        {error && <p role="alert">{error} <button type="button" onClick={() => void load()}>Επανάληψη</button></p>}
        {loading ? <p>Φόρτωση…</p> : <div className="scroll-x" style={{marginTop:18}}>
          <table className="lead-grid"><thead><tr><th>Επιχείρηση</th><th>Πόλη</th><th>Τηλέφωνο</th><th>Πηγή</th><th>Κατάσταση</th><th>Ενέργειες</th></tr></thead>
          <tbody>{items.length ? items.map(lead => <tr key={lead.id}>
            <td data-label="Επιχείρηση">
            <LeadHeader lead={lead} offset={skew.current} events={lead.has_meeting?agenda[lead.id]:undefined} offline={offline}
              pending={!!counts?.canReadCalendar&&lead.has_meeting&&lead.status!=='lost'&&!offline&&!agenda[lead.id]}
              act={({action})=>{
                if(action==='notes'||action==='schedule')editNote({lead,schedule:action==='schedule'});
                if(action==='meet'||action==='visit'||action==='convert')
                  open({lead,action:action==='meet'?'Meet':action==='visit'?'Ραντεβού':'Μετατροπή σε πελάτη'});
              }}/>
            {lead.website_details&&<WebsiteLeadDetails details={lead.website_details}/>}
            <LeadNotes lead={lead} edit={()=>editNote({lead,schedule:false})}/></td><td data-label="Πόλη">{lead.city||'—'}</td><td data-label="Τηλέφωνο"><LeadPhone lead={lead}/></td>
            <td data-label="Πηγή">{lead.source||'—'}</td><td data-label="Κατάσταση">
              <div className="lead-stages" role="group" aria-label={'Κατάσταση για '+lead.company_name}>
                {(Object.keys(names) as Lead['status'][]).map(stage=>
                  <button type="button" key={stage} data-stage={stage} aria-pressed={lead.status===stage}
                    disabled={changing!==null||!!lead.client_id} onClick={()=>void changeStatus(lead,stage)}>{names[stage]}</button>)}
              </div>
            </td>
            <td data-label="Ενέργειες">
              {lead.status==='retry'&&!lead.client_id
                ? <LeadContact lead={lead} canMessage={!!counts?.canMessage}/>
                : <div className="lead-contact"><AddLeadContact lead={lead}/></div>}
              {counts?.canMessage&&lead.status==='retry'&&lead.callback&&noteAction(lead.notes[0]?.text??'').command==='na'&&
               <button type="button" className="button button-outline msg-launch out-missed" onClick={()=>compose(lead)}>
               <CitySymbol name={missedChannel(lead.phone)==='sms'?'chat':'envelope'}/>{missedChannel(lead.phone)==='sms'?'SMS':'Email'} · Αναπάντητη κλήση</button>}
              <div className="lead-options">
               {(['Meet','Ραντεβού','Μετατροπή σε πελάτη'] as const).map(action=>lead.client_id&&action==='Μετατροπή σε πελάτη'?
                 <Link key={action} className="button button-outline" href={'/clients/'+lead.client_id}>Καρτέλα πελάτη</Link>:
                 action==='Μετατροπή σε πελάτη'?
                 <button key={action} type="button" disabled={changing!==null} className="button button-outline" onClick={()=>open({action,lead})}>{action}</button>:
                 <BookLead key={action} action={action} offset={skew.current} events={lead.has_meeting?agenda[lead.id]:undefined}
                  disabled={changing!==null||!counts?.canReadCalendar||lead.status==='lost'}
                  loading={lead.has_meeting&&!offline&&!agenda[lead.id]} open={()=>open({action,lead})}/>)}
               <button type="button" className="button button-red" disabled={changing!==null}
                 aria-label={'Διαγραφή lead · '+lead.company_name} onClick={()=>confirmDelete(lead)}>Διαγραφή</button>
              </div>
            </td>
          </tr>) : <tr><td colSpan={6}>Δεν υπάρχουν leads με αυτά τα φίλτρα.</td></tr>}</tbody></table>
        </div>}
      </div>
    </section>
    {editor&&<LeadNoteEditor {...editor} lead={{...editor.lead,notes:items.find(l=>l.id===editor.lead.id)?.notes??editor.lead.notes}} offset={skew.current} close={()=>editNote(undefined)}
      complete={(msg,command)=>{if(command==='na'&&counts?.canMessage&&missedChannel(editor.lead.phone)==='email')compose(editor.lead);
      editNote(undefined);setSaved(msg);void load()}}/>}
    {messageLead&&<DirectMessage target={{id:messageLead.id,source:'lead',channel:missedChannel(messageLead.phone),name:messageLead.company_name,
       address:missedChannel(messageLead.phone)==='sms'?messageLead.phone??'':String(messageLead.email||messageLead.website_details?.email||'')}} close={()=>compose(undefined)}/>}
    {deleting&&<DeleteLead lead={deleting} close={()=>confirmDelete(undefined)}
      complete={msg=>{confirmDelete(undefined);setSaved(msg);void load()}}/>}
    {modal&&<LeadActionForm {...modal} initialVat={modal.action==='Μετατροπή σε πελάτη'?noteVat(modal.lead.notes):undefined}
      close={()=>{open(undefined);if(modal.action!=='Μετατροπή σε πελάτη')void load()}} complete={msg=>{open(undefined);setSaved(msg);void load()}}/>}
  </>;
}

'use client';
import {useCityLive} from './city-live';
import {CityEditor} from './city-editor';

import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { CityTimologioImport } from './city-timologio-import';
import { CityRegistryDetails, ManualAddress, AutomaticVat, type Approval } from './city-vat-lookup';
import type { VatLookupResult } from '@/lib/city-vat-fields';

type ClientForm = {
  name:string; trade_name:string; email:string; phone:string; city:string; notes:string; backstage_reference:string;
};
type Client = ClientForm & {
  id:string; version:number; created_at:string; linked_leads:number;
  timologio_customer_code:string|null; vat_country:string|null; vat_number:string|null;
  billing_address:string|null; registry_source:'gemi'|'vies'|'manual'|null; registry_data:VatLookupResult|null;
};
type Lead = { id:string; company_name:string };
type LinkedLead = Lead & {client_id:string};
type Data = {clients:Client[];unlinked_leads:Lead[];linked_leads:LinkedLead[];can_import_timologio:boolean;vat_lookup:boolean};

const blank:ClientForm={name:'',trade_name:'',email:'',phone:'',city:'',notes:'',backstage_reference:''};
const fields:(keyof ClientForm)[]=['name','trade_name','email','phone','city','notes','backstage_reference'];
const labels:Record<keyof ClientForm,string>={
  name:'Επωνυμία *', trade_name:'Διακριτικός τίτλος', email:'Email',phone:'Τηλέφωνο',city:'Πόλη',
  notes:'Σημειώσεις',backstage_reference:'BackStage reference (αντιστοίχιση υπολοίπου)'
};
const limits:Record<keyof ClientForm,number>={
  name:200,trade_name:500,email:254,phone:60,city:120,notes:2000,backstage_reference:180
};

export function CityClients() {
  const [data,setData]=useState<Data>({clients:[],unlinked_leads:[],linked_leads:[],can_import_timologio:false,vat_lookup:false});
  const [form,setForm]=useState<ClientForm>(blank);
  const [editForm,setEditForm]=useState<ClientForm>(blank);
  const [showNew,setShowNew]=useState(false);
  const [showImport,setShowImport]=useState(false);
  const [registry,approve]=useState<Approval|null>();
  const filled=useRef<Partial<ClientForm>>({});
  const [editing,setEditing]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [selected,setSelected]=useState<Record<string,string>>({});
  const [search,setSearch]=useState('');
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const createKey=useRef<string|null>(null);
  const clientRequest=useRef(0);

  const refresh=useCallback(async () => {
    const request=++clientRequest.current;
    try {
      const query=new URLSearchParams({q:search.trim()});
      const response=await fetch('/api/city/clients?'+query,{credentials:'same-origin',cache:'no-store'});
      if (!response.ok) throw new Error(response.status===403
        ? 'Δεν έχεις πρόσβαση στο πελατολόγιο.' : 'Αδυναμία φόρτωσης πελατών.');
      const next=await response.json() as Data;
      if (request===clientRequest.current) {setData(next);setError('');}
    } catch (caught) {
      if (request===clientRequest.current) setError(caught instanceof Error?caught.message:'Σφάλμα φόρτωσης');
    } finally {if (request===clientRequest.current) setLoading(false);}
  },[search]);
  useCityLive('clients leads',refresh);
  useEffect(()=>{
    const timer=setTimeout(()=>void refresh(),search?250:0);
    return ()=>clearTimeout(timer);
  },[refresh,search]);

  const payload=(value:ClientForm) => ({
    name:value.name.trim(),trade_name:value.trade_name.trim()||null,
    email:value.email.trim()||null,phone:value.phone.trim()||null,
    city:value.city.trim()||null,notes:value.notes.trim()||null,
    backstage_reference:value.backstage_reference.trim()||null
  });
  const failure=(status:number) =>
    status===403?'Δεν έχεις δικαίωμα καταχώρισης.':
    status===409?'Τα δεδομένα έχουν αλλάξει. Ανανεώθηκε η λίστα.':
    status===404?'Η εγγραφή δεν είναι πλέον διαθέσιμη.':
    'Η ενέργεια δεν αποθηκεύτηκε.';

  async function create(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || registry===null || !form.name.trim()) return;
    setBusy(true);setError('');setMessage('');
    const key=createKey.current||crypto.randomUUID();
    createKey.current=key;
    try {
      const response=await fetch('/api/city/clients',{
        method:'POST',credentials:'same-origin',
        headers:{'Content-Type':'application/json','Idempotency-Key':key},
        body:JSON.stringify({...payload(form),registry:registry?.source==='manual'?
          {...registry,address:new FormData(event.currentTarget).get('billing_address')}:registry})
      });
      if (!response.ok) throw new Error(response.status===409&&registry?'Το ΑΦΜ υπάρχει ήδη ή ο έλεγχος έληξε. Έλεγξε το πελατολόγιο.':failure(response.status));
      createKey.current=null;setForm(blank);setShowNew(false);
      await refresh();setMessage('Ο πελάτης αποθηκεύτηκε.');
    } catch(caught) {
      setError(caught instanceof Error?caught.message:'Σφάλμα δημιουργίας');
    } finally {setBusy(false);}
  }

  function beginEdit(client:Client) {
    setEditing(client.id);
    setEditForm({
      name:client.name,trade_name:client.trade_name||'',email:client.email||'',phone:client.phone||'',
      city:client.city||'',notes:client.notes||'',
      backstage_reference:client.backstage_reference||''
    });
    setError('');setMessage('');
  }
  async function save(event:FormEvent<HTMLFormElement>,client:Client) {
    event.preventDefault();
    if (busy || !editForm.name.trim()) return;
    setBusy(true);setError('');setMessage('');
    try {
      const response=await fetch('/api/city/clients/'+encodeURIComponent(client.id),{
        method:'PUT',credentials:'same-origin',
        headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},
        body:JSON.stringify({version:client.version,...payload(editForm)})
      });
      if (!response.ok) {
        if (response.status===409||response.status===404) await refresh();
        throw new Error(failure(response.status));
      }
      setEditing(null);await refresh();
      setMessage('Οι αλλαγές του πελάτη αποθηκεύτηκαν.');
    } catch(caught) {setError(caught instanceof Error?caught.message:'Σφάλμα επεξεργασίας');}
    finally {setBusy(false);}
  }
  async function archive(client:Client) {
    if (busy || !window.confirm('Να αρχειοθετηθεί ο πελάτης; Τα συνδεδεμένα Leads και το ιστορικό παραμένουν.')) return;
    setBusy(true);setError('');setMessage('');
    try {
      const response=await fetch('/api/city/clients/'+encodeURIComponent(client.id),{
        method:'DELETE',credentials:'same-origin',
        headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},
        body:JSON.stringify({version:client.version})
      });
      if (!response.ok) {
        if (response.status===409||response.status===404) await refresh();
        throw new Error(failure(response.status));
      }
      setEditing(null);await refresh();setMessage('Ο πελάτης αρχειοθετήθηκε. Τα ιστορικά δεδομένα παραμένουν.');
    } catch(caught) {setError(caught instanceof Error?caught.message:'Σφάλμα αρχειοθέτησης');}
    finally {setBusy(false);}
  }
  async function linkLead(client:Client) {
    const leadId=selected[client.id];
    if (busy||!leadId) return;
    setBusy(true);setError('');setMessage('');
    try {
      const response=await fetch('/api/city/clients/'+encodeURIComponent(client.id)+'/leads',{
        method:'POST',credentials:'same-origin',
        headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},
        body:JSON.stringify({lead_id:leadId})
      });
      if (!response.ok) {
        if (response.status===409||response.status===404) await refresh();
        throw new Error(failure(response.status));
      }
      setSelected(s=>({...s,[client.id]:''}));
      await refresh();setMessage('Το Lead συνδέθηκε με τον πελάτη.');
    } catch(caught) {setError(caught instanceof Error?caught.message:'Σφάλμα σύνδεσης Lead');}
    finally {setBusy(false);}
  }
  const visible=data.clients;

  const renderForm=(value:ClientForm,onChange:(next:ClientForm)=>void,id:string) => (
    <div className="identity-fields">
      {fields.map(key=><label key={key}>{labels[key]}
        {key==='notes'?
          <textarea rows={3} maxLength={limits[key]} value={value[key]}
            onChange={event=>onChange({...value,[key]:event.target.value})}
            style={{display:'block',width:'100%',padding:9}}/>:
          <input required={key==='name'} type={key==='email'?'email':'text'}
            maxLength={limits[key]} value={value[key]}
            onChange={event=>onChange({...value,[key]:event.target.value})}
            id={id+'-'+key} style={{display:'block',width:'100%',padding:9}}/>}
      </label>)}
    </div>
  );

  return <>
    <div className="metrics three">
      <div className="metric"><span className="eyebrow">Πελάτες</span><strong>{data.clients.length}</strong><small>Πελάτες στη λίστα</small></div>
      <div className="metric"><span className="eyebrow">Συνδεδεμένα Leads</span><strong>{data.linked_leads.length}</strong><small>Συνδεδεμένα ενεργά Leads</small></div>
      <div className="metric"><span className="eyebrow">Διαθέσιμα Leads</span><strong>{data.unlinked_leads.length}</strong><small>Χωρίς πελάτη</small></div>

    </div>
    <section className="panel">
      <header><h2>Πελατολόγιο ILUMA</h2><p>Αναζήτηση με επωνυμία, διακριτικό τίτλο ή ΑΦΜ.</p></header>
      <div className="panel-body">
        <div style={{display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}}>
          <button type="button" className="button button-green" disabled={busy}
            data-new-record onClick={()=>{setError('');approve(undefined);filled.current={};createKey.current=null;setForm(blank);setShowNew(true)}}>{showNew?'Ακύρωση':'+ Νέος Πελάτης'}</button>
          {data.can_import_timologio&&!showImport&&<button type="button" className="button button-outline" disabled={busy}
            onClick={()=>setShowImport(true)}>Εισαγωγή από timologio</button>}
          <input aria-label="Αναζήτηση πελατών" placeholder="Αναζήτηση πελατών…"
            value={search} onChange={e=>setSearch(e.target.value)}
            style={{padding:9,minWidth:210}}/>
        </div>
        {showImport&&<CityTimologioImport onClose={()=>setShowImport(false)} onImported={result=>{
          setShowImport(false);setMessage(result);void refresh();
        }} />}
        {showNew&&<CityEditor title="Νέος πελάτης" busy={busy} error={error} dismiss={()=>setShowNew(false)}>
          <form onSubmit={event=>void create(event)}>
          <AutomaticVat disabled={busy} change={(value,entry)=>{
            approve(value);createKey.current=null;
            const prev=filled.current;
            const next:Partial<ClientForm>=entry?{name:entry.name||'',trade_name:entry.title||'',email:entry.email||'',phone:entry.phone||'',city:entry.city||''}:{};
            filled.current=next;
            setForm(old=>{
              const updated={...old};
              for(const field of fields)if(!old[field]||old[field]===prev[field])updated[field]=next[field]||'';
              return updated;
            });
          }}/>
          {registry?.source==='manual'&&<><ManualAddress/><small>Το ΑΦΜ θα αποθηκευτεί με ένδειξη «Χειροκίνητη καταχώριση».</small></>}
          {renderForm(form,v=>{createKey.current=null;setForm(v);},'new')}
          <button type="submit" className="button button-green" disabled={busy||registry===null} style={{marginTop:12}}>Αποθήκευση πελάτη</button>
        </form></CityEditor>}
        {message&&<p role="status">{message}</p>}
        {error&&<p role="alert">{error} <button type="button" onClick={()=>void refresh()}>Ανανέωση</button></p>}
        {loading?<p>Φόρτωση πελατών…</p>:
          <div className="scroll-x" style={{marginTop:18}}>
            <table className="client-grid"><thead><tr><th>Πελάτης</th><th>Επικοινωνία</th><th>Πόλη</th><th>Leads</th><th>Ενέργειες</th></tr></thead>
              <tbody>{visible.length?visible.map(client=><Fragment key={client.id}>
                <tr>
                  <td data-label="Πελάτης"><Link href={'/clients/'+client.id}><b>{client.name}</b></Link>{client.trade_name&&<small>Δ. τίτλος · {client.trade_name}</small>}{client.vat_number&&<small style={{display:'block'}}>
                    {['ΑΦΜ',client.vat_country,client.vat_number].filter(Boolean).join(' ')}
                  </small>}
                  {client.registry_source==='manual'&&<small>Χειροκίνητη καταχώριση ΑΦΜ</small>}
                  {client.registry_data&&<details><summary>{client.registry_source==='gemi'?'Στοιχεία ΓΕΜΗ':'Στοιχεία VIES'}</summary>
                    <CityRegistryDetails result={client.registry_data} />
                  </details>}</td>
                  <td data-label="Επικοινωνία">{client.email?<a href={'mailto:'+client.email}>{client.email}</a>:'—'}{client.phone&&<small><a href={'tel:'+client.phone}>{client.phone}</a></small>}</td>
                  <td data-label="Πόλη">{client.city||'—'}{client.billing_address&&<small style={{display:'block'}}>{client.billing_address}</small>}</td>
                  <td data-label="Leads">{client.linked_leads}</td>
                  <td data-label="Ενέργειες">
                    <div style={{display:'flex',gap:7,flexWrap:'wrap'}}>
                      <Link className="button button-outline" href={'/clients/'+client.id}>
                        Καρτέλα
                      </Link>
                      {data.vat_lookup&&client.vat_number&&<Link className="button button-outline"
                        href={'/vat-lookup?'+new URLSearchParams({country:client.vat_country||'EL',vat:client.vat_number})}>Έλεγχος ΑΦΜ</Link>}
                      <button type="button" className="button button-outline" disabled={busy}
                        onClick={()=>beginEdit(client)}>Επεξεργασία</button>
                      <button type="button" className="button button-red" disabled={busy}
                        onClick={()=>void archive(client)}>Διαγραφή</button>
                    </div>
                  <details className="link-lead"><summary>Σύνδεση με Lead</summary>
                  <div style={{display:'flex',gap:12,flexWrap:'wrap',alignItems:'center',padding:'8px 0'}}>
                    <span>Συνδεδεμένα: {data.linked_leads.filter(l=>l.client_id===client.id).map(l=>l.company_name).join(', ')||'—'}</span>
                    {data.unlinked_leads.length>0&&<>
                      <select aria-label={'Lead για '+client.name} disabled={busy}
                        value={selected[client.id]||''}
                        onChange={e=>setSelected(s=>({...s,[client.id]:e.target.value}))}>
                        <option value="">Επίλεξε Lead…</option>
                        {data.unlinked_leads.map(lead=><option key={lead.id} value={lead.id}>{lead.company_name}</option>)}
                      </select>
                      <button type="button" className="button button-outline"
                        disabled={busy||!selected[client.id]} onClick={()=>void linkLead(client)}>
                        Σύνδεση Lead
                      </button>
                    </>}
                  </div>
                  </details>
                </td></tr>
                {editing===client.id&&<tr className="editor-row"><td colSpan={5}>
                  <CityEditor title="Επεξεργασία πελάτη" busy={busy} error={error} dismiss={()=>setEditing(null)}>
                  <form onSubmit={event=>void save(event,client)} style={{padding:'12px 0'}}>

                    {renderForm(editForm,setEditForm,'edit')}
                    <div style={{display:'flex',gap:8,marginTop:12}}>
                      <button type="submit" className="button button-green" disabled={busy}>Αποθήκευση αλλαγών</button>
                      <button type="button" className="button button-outline" disabled={busy}
                        onClick={()=>setEditing(null)}>Ακύρωση</button>
                    </div>
                  </form></CityEditor>
                </td></tr>}
              </Fragment>):<tr><td colSpan={5}>{search?'Δεν βρέθηκαν πελάτες.':'Δεν υπάρχουν ακόμη πελάτες.'}</td></tr>}</tbody>
            </table>
          </div>}
      </div>
    </section>
  </>;
}

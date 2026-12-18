'use client';
import {CityEditor} from './city-editor';

import {LeadCsv} from './city-lead-csv';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, Fragment, type FormEvent } from 'react';

type Lead = {
  last_contact:string|null;next_callback:string|null;
  id: string; company_name: string; city: string | null;
  phone: string | null; source: string | null;
  status: 'to_call' | 'retry' | 'booked' | 'qualified' | 'lost';
  created_at: string; version: number;
  client_id?:string|null;
  website_details?: Record<string,unknown> | null;
};
type Payload = { total:number;to_call:number;retry:number;booked:number; organization_id: string; more:boolean;leads: Lead[] };
type FormState = { company_name: string; city: string; phone: string; source: string };
const initial: FormState = { company_name: '', city: '', phone: '', source: 'manual' };
const names: Record<Lead['status'], string> = {
  to_call: 'Για κλήση', retry: 'Επανάκληση', booked: 'Ραντεβού',
  qualified: 'Qualified', lost: 'Χαμένο'
};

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
        <dt><strong>{label}</strong></dt><dd style={{margin:0,whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{value}</dd>
      </div>:null;
    })}</dl>
  </details>;
}

export function CityLeads() {
  const [query,filter]=useState(''),[status,select]=useState(''),[offset,page]=useState(0),[more,setMore]=useState(false);
  const [counts,setCounts]=useState<Payload>();
  const request=useRef(0);
  useEffect(()=>{filter(new URLSearchParams(location.search).get('find')||'')},[]);
  const [items, setItems] = useState<Lead[]>([]);
  const [form, setForm] = useState<FormState>(initial);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [changing, setChanging] = useState<string | null>(null);
  const [editingLeadId, setEditingLeadId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<FormState>(initial);
  const [savingDetails, setSavingDetails] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState('');
  const retryKey = useRef<string | null>(null);

  const load = useCallback(async () => {
    const current=++request.current;setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/city/leads?'+new URLSearchParams({q:query,status,offset:String(offset)}), { cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) throw new Error(response.status === 503
        ? 'Το CRM δεν έχει ενεργοποιηθεί ακόμη.' : response.status === 403
        ? 'Δεν έχεις πρόσβαση στο πελατολόγιο.' : 'Δεν ήταν δυνατή η φόρτωση των Leads.');
      const data = await response.json() as Payload;
      if(current===request.current){
       if(offset&&offset>=data.total){page(Math.floor(Math.max(0,data.total-1)/100)*100);return}
       setCounts(data);setItems(data.leads);setMore(data.more)
      }
    } catch (caught) {
      if(current===request.current){
       setCounts(undefined);setItems([]);setMore(false);
       setError(caught instanceof Error ? caught.message : 'Σφάλμα φόρτωσης');
      }
    } finally { if(current===request.current)setLoading(false); }
  }, [query,status,offset]);

  useEffect(() => { const timer=setTimeout(()=>void load(),220);return ()=>clearTimeout(timer); }, [load]);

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
          phone: form.phone.trim() || null,
          source: form.source.trim() || null
        })
      });
      if (!response.ok) throw new Error(response.status === 403
        ? 'Δεν επιτρέπεται η καταχώριση.' : response.status === 503
        ? 'Το CRM δεν είναι διαθέσιμο.' : 'Η καταχώριση απέτυχε.');
      retryKey.current = null;
      setSaved('Το Lead αποθηκεύτηκε στη βάση.');
      setEditing(false); setForm(initial);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Σφάλμα αποθήκευσης');
    } finally { setSaving(false); }
  }

  async function changeStatus(lead: Lead, status: Lead['status']) {
    if (changing || status === lead.status) return;
    setChanging(lead.id); setError(''); setSaved('');
    try {
      const response = await fetch('/api/city/leads/' + encodeURIComponent(lead.id), {
        method: 'PATCH', credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID()
        },
        body: JSON.stringify({ status, expected_status: lead.status })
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

  function startLeadEdit(lead: Lead) {
    setEditingLeadId(lead.id);
    setEditForm({
      company_name: lead.company_name,
      city: lead.city || '',
      phone: lead.phone || '',
      source: lead.source || ''
    });
    setError(''); setSaved('');
  }

  function detailError(status: number) {
    if (status === 403) return 'Δεν έχεις δικαίωμα επεξεργασίας ή διαγραφής.';
    if (status === 404) return 'Το Lead δεν υπάρχει πλέον στη λίστα.';
    if (status === 409) return 'Το Lead έχει αλλάξει. Η λίστα ανανεώθηκε.';
    return 'Η ενέργεια δεν αποθηκεύτηκε.';
  }

  async function saveLeadDetails(event: FormEvent<HTMLFormElement>, lead: Lead) {
    event.preventDefault();
    if (saving || changing || savingDetails || !editForm.company_name.trim()) return;
    setSavingDetails(lead.id); setError(''); setSaved('');
    try {
      const response = await fetch('/api/city/leads/' + encodeURIComponent(lead.id), {
        method: 'PUT', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          version: lead.version,
          company_name: editForm.company_name.trim(),
          city: editForm.city.trim() || null,
          phone: editForm.phone.trim() || null,
          source: editForm.source.trim() || null
        })
      });
      if (!response.ok) {
        const description = detailError(response.status);
        if (response.status === 404 || response.status === 409) await load();
        throw new Error(description);
      }
      setEditingLeadId(null);
      await load();
      setSaved('Οι αλλαγές του Lead αποθηκεύτηκαν στη βάση.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Σφάλμα επεξεργασίας');
    } finally { setSavingDetails(null); }
  }

  async function convert(lead:Lead){
    if(savingDetails||changing||!window.confirm('Να δημιουργηθεί καρτέλα για '+lead.company_name+' και να συνδεθεί με αυτό το lead;'))return;
    setSavingDetails(lead.id);setError('');setSaved('');
    try{
      const response=await fetch('/api/city/clients',{method:'POST',
        headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},
        body:JSON.stringify({fromLead:lead.id,version:lead.version})});
      const data=await response.json();
      if(!response.ok)throw Error(response.status===403?'Δεν έχεις πρόσβαση στη μετατροπή.':data.error);
      await load();
      setSaved('Η καρτέλα πελάτη είναι διαθέσιμη. Άνοιξε τα έργα για να καταχωρίσεις τη συμφωνία.');
    }catch(error){setError(error instanceof Error?error.message:'Η μετατροπή δεν ολοκληρώθηκε.')}
    finally{setSavingDetails(null)}
  }

  async function removeLead(lead: Lead) {
    if (saving || changing || savingDetails) return;
    if (!window.confirm('Να διαγραφεί το Lead από τη λίστα; Το ιστορικό επικοινωνίας θα διατηρηθεί.')) return;
    setSavingDetails(lead.id); setError(''); setSaved('');
    try {
      const response = await fetch('/api/city/leads/' + encodeURIComponent(lead.id), {
        method: 'DELETE', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ version: lead.version })
      });
      if (!response.ok) {
        const description = detailError(response.status);
        if (response.status === 404 || response.status === 409) await load();
        throw new Error(description);
      }
      setEditingLeadId(null);
      await load();
      setSaved('Το Lead αφαιρέθηκε από τη λίστα. Το ιστορικό παραμένει.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Σφάλμα διαγραφής');
    } finally { setSavingDetails(null); }
  }

  return <>
    <div className="metrics four">
      <div className="metric"><span className="eyebrow">LEADS</span><strong>{counts?.total??"—"}</strong><small>Σε όλες τις σελίδες της επιλογής</small></div>
      <div className="metric"><span className="eyebrow">Για κλήση</span><strong>{counts?.to_call??"—"}</strong></div>
      <div className="metric"><span className="eyebrow">Επανάκληση</span><strong>{counts?.retry??"—"}</strong></div>
      <div className="metric"><span className="eyebrow">Ραντεβού</span><strong>{counts?.booked??"—"}</strong></div>
    </div>
    <section className="panel">
      <header><h2>Επαφές πωλήσεων</h2><p>Για υπάρχοντα πελάτη, επίλεξε σύνδεση του lead από το πελατολόγιο.</p></header>
      <div className="panel-body">
        <div className="city-client-actions">
        <input aria-label="Αναζήτηση lead" placeholder="Όνομα, πόλη, πηγή, τηλέφωνο" value={query} onChange={e=>{filter(e.target.value);page(0)}}/>
        <select aria-label="Φίλτρο κατάστασης" value={status} onChange={e=>{select(e.target.value);page(0)}}><option value="">Όλες οι καταστάσεις</option>{Object.entries(names).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select>
        <button className="button button-outline" disabled={!offset||loading} onClick={()=>page(offset-100)}>Προηγούμενα</button>
        <span>Σελίδα {offset/100+1} από {Math.max(1,Math.ceil((counts?.total||0)/100))}</span><button className="button button-outline" disabled={!more||loading} onClick={()=>page(offset+100)}>Επόμενα</button></div>
        <LeadCsv reload={load}/>
        <button className="button button-green" type="button" data-new-record onClick={() => {setError('');setEditing(true)}}>{editing ? 'Ακύρωση' : '+ Νέο Lead'}</button>
        {editing && <CityEditor title="Νέο Lead" busy={saving} error={error} dismiss={()=>setEditing(false)}>
        <form onSubmit={submit}>
          <label>Επιχείρηση *<input required maxLength={200} value={form.company_name} onChange={e => { retryKey.current=null;setForm(f=>({...f, company_name:e.target.value})); }} placeholder="Επωνυμία επιχείρησης" /></label>
          <label>Πόλη<input maxLength={120} value={form.city} onChange={e => { retryKey.current=null;setForm(f=>({...f,city:e.target.value})); }} /></label>
          <label>Τηλέφωνο<input maxLength={60} value={form.phone} onChange={e => { retryKey.current=null;setForm(f=>({...f,phone:e.target.value})); }} /></label>
          <label>Πηγή<input maxLength={120} value={form.source} onChange={e => { retryKey.current=null;setForm(f=>({...f,source:e.target.value})); }} /></label>
          <button className="button button-green" type="submit" disabled={saving}>{saving?'Αποθήκευση…':'Αποθήκευση Lead'}</button>
        </form></CityEditor>}
        {saved && <p role="status">{saved}</p>}
        {error && <p role="alert">{error} <button type="button" onClick={() => void load()}>Επανάληψη</button></p>}
        {loading ? <p>Φόρτωση…</p> : <div className="scroll-x" style={{marginTop:18}}>
          <table className="lead-grid"><thead><tr><th>Επιχείρηση</th><th>Πόλη</th><th>Τηλέφωνο</th><th>Πηγή</th><th>Κατάσταση</th><th>Ενέργειες</th></tr></thead>
          <tbody>{items.length ? items.map(lead => <Fragment key={lead.id}><tr>
            <td data-label="Επιχείρηση"><b>{lead.company_name}</b><small>{new Date(lead.created_at).toLocaleDateString('el-GR',{timeZone:'Europe/Athens'})}</small> {lead.last_contact&&<small>Τελευταία επικοινωνία · {new Date(lead.last_contact).toLocaleString('el-GR',{timeZone:'Europe/Athens'})}</small>}
            {lead.next_callback&&<small>Επανάκληση · {lead.next_callback.slice(0,10).split('-').reverse().join('/')} {lead.next_callback.slice(11)}</small>}
            {lead.website_details&&<WebsiteLeadDetails details={lead.website_details}/>}</td><td data-label="Πόλη">{lead.city||'—'}</td><td data-label="Τηλέφωνο">{lead.phone?<a href={'tel:'+lead.phone}>{lead.phone}</a>:'—'}</td>
            <td data-label="Πηγή">{lead.source||'—'}</td><td data-label="Κατάσταση">
              <select aria-label={'Κατάσταση για ' + lead.company_name}
                value={lead.status} disabled={changing !== null || savingDetails !== null}
                onChange={event => void changeStatus(lead, event.target.value as Lead['status'])}
                style={{minWidth:140,padding:7,borderRadius:6}}>
                {(Object.keys(names) as Lead['status'][]).map(status =>
                  <option value={status} key={status}>{names[status]}</option>
                )}
              </select>
            </td>
            <td data-label="Ενέργειες">
              <div className="city-client-actions">
                <Link className="button button-green" href={'/quick-log?lead='+lead.id}>Quick Log</Link>
                {lead.client_id?<Link className="button button-outline" href={'/clients/'+lead.client_id+'?view=projects'}>Καρτέλα και έργα</Link>:
                  <button type="button" className="button button-outline" disabled={savingDetails!==null||changing!==null} onClick={()=>void convert(lead)}>Μετατροπή σε πελάτη</button>}
                <button className="button button-outline" type="button"
                  disabled={savingDetails !== null || changing !== null}
                  onClick={() => startLeadEdit(lead)}>Επεξεργασία</button>
                <Link className="button button-outline" href={'/callbacks?lead='+lead.id+'&name='+encodeURIComponent(lead.company_name)}>Επανάκληση</Link>
                <Link className="button button-outline" href={'/calendar?lead='+lead.id+'&name='+encodeURIComponent(lead.company_name)}>Ραντεβού</Link>
                <button className="button button-red" type="button"
                  disabled={savingDetails !== null || changing !== null}
                  onClick={() => void removeLead(lead)}>Διαγραφή</button>
              </div>
            </td>
          </tr>
          {editingLeadId === lead.id && <tr className="editor-row"><td colSpan={6}><CityEditor title="Επεξεργασία Lead" busy={savingDetails!==null} error={error} dismiss={()=>setEditingLeadId(null)}>
            <form onSubmit={event => void saveLeadDetails(event, lead)}
              style={{display:'grid',gap:10,maxWidth:520,padding:'12px 0'}}>

              <label>Επιχείρηση *<input required maxLength={200} value={editForm.company_name}
                onChange={event => setEditForm(f=>({...f,company_name:event.target.value}))}/></label>
              <label>Πόλη<input maxLength={120} value={editForm.city}
                onChange={event => setEditForm(f=>({...f,city:event.target.value}))}/></label>
              <label>Τηλέφωνο<input maxLength={60} value={editForm.phone}
                onChange={event => setEditForm(f=>({...f,phone:event.target.value}))}/></label>
              <label>Πηγή<input maxLength={120} value={editForm.source}
                onChange={event => setEditForm(f=>({...f,source:event.target.value}))}/></label>
              <div style={{display:'flex',gap:8}}>
                <button type="submit" className="button button-green" disabled={savingDetails!==null}>
                  {savingDetails===lead.id?'Αποθήκευση…':'Αποθήκευση αλλαγών'}
                </button>
                <button type="button" className="button button-outline" disabled={savingDetails!==null}
                  onClick={() => setEditingLeadId(null)}>Ακύρωση</button>
              </div>
            </form></CityEditor>
          </td></tr>}
          </Fragment>) : <tr><td colSpan={6}>Δεν υπάρχουν Leads ακόμη.</td></tr>}</tbody></table>
        </div>}
      </div>
    </section>
  </>;
}

'use client';
import {useCityStream,useLiveVersion} from './city-live';
import {registerCity,disableCityPush,DeviceSetup} from './city-push-settings';
import {CityInbox} from './city-team';
import Link from 'next/link';
import { useState,useRef,useEffect,type ReactNode } from 'react';
import { modules,type ModuleSlug } from '@/lib/modules';
import { authClient } from '@/lib/auth-client';
import { CityMark,CitySymbol,type SymbolName } from './city-symbol';

const groups={Overview:'Χώρος εργασίας',Sales:'Πελατολόγιο',Operations:'Οργάνωση',Finance:'Οικονομικά',System:'Σύστημα'};
const labels:Partial<Record<ModuleSlug,string>>={home:'Επισκόπηση',clients:'Πελάτες',calendar:'Ημερολόγιο',monthly:'Συνδρομές',renewals:'Ανανεώσεις',invoices:'Παραστατικά myDATA',projects:'Συμφωνίες',board:'Έργα · Board',remaining:'Υπόλοιπα',year:'Ετήσια εικόνα'};
const icons:Record<ModuleSlug,SymbolName>={home:'layout-dashboard',clients:'users',leads:'contact-round',calendar:'calendar-days',monthly:'repeat',renewals:'refresh-cw',invoices:'receipt-text',proposals:'file-text',projects:'files',remaining:'wallet',year:'calendar-days','bank-transfers':'landmark',settings:'settings',board:'layout-dashboard',ideas:'file-text','vat-lookup':'search','to-do':'circle-check'};
const navigation=modules.filter(m=>!['board','calendar'].includes(m.slug));
const label=(m:typeof modules[number])=>labels[m.slug]||m.label;
const normalize=(text:string)=>text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
type Hit={name:string;id:string;kind:string};
function destination(h:Hit){
 if(h.kind==='client')return '/clients/'+h.id;
 if(['payment','document','agreement'].includes(h.kind))return '/clients/'+h.id+'?view='+(h.kind==='document'?'cityDocuments':'projects');
 return '/'+(h.kind==='lead'?'leads':h.kind)+'?find='+encodeURIComponent(h.name)
}
function Finder(){
 const ref=useRef<HTMLDialogElement>(null);
 const [query,setQuery]=useState('');
 const [hits,setHits]=useState<Hit[]>([]);
 const [notice,setNotice]=useState('');
 const term=query.trim();
 const searchVersion=useLiveVersion('clients leads work documents agreements payments');
 function open(){ref.current?.showModal();ref.current?.querySelector('input')?.focus()}
 useEffect(()=>{
  function shortcut(e:KeyboardEvent){if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();open()}}
  window.addEventListener('keydown',shortcut);return ()=>window.removeEventListener('keydown',shortcut)
 },[]);
 useEffect(()=>{
  setHits([]);setNotice('');
  if(term.length<2)return;
  const abort=new AbortController();
  const id=setTimeout(async()=>{
   try{
    const [response,other]=await Promise.all(['/api/city/clients','/api/city/work'].map(path=>fetch(path+'?q='+encodeURIComponent(term),{cache:'no-store',signal:abort.signal})));
    if(!response.ok)throw Error();
    const data=await response.json();const extra:Hit[]=other.ok?(await other.json()).matches:[];
    if(abort.signal.aborted)return;
    setHits([...data.clients.slice(0,8).map(({name,id}:Hit)=>({name,id,kind:'client'})),...extra.filter(h=>h.kind!=='client')]);
    if(!data.clients.length&&!extra.length)setNotice('Δεν βρέθηκε εγγραφή.');
   }catch{if(!abort.signal.aborted)setNotice('Η αναζήτηση πελατών δεν είναι διαθέσιμη.')}
  },280);
  return ()=>{clearTimeout(id);abort.abort()};
 },[term,searchVersion]);
 return <>
  <button type="button" className="city-search flex items-center gap-3" aria-label="Αναζήτηση" onClick={open}><CitySymbol name="search"/><span>Αναζήτηση στο CITY</span><kbd>Ctrl K</kbd></button>
  <dialog className="city-finder" ref={ref} aria-label="Αναζήτηση" onClose={()=>setQuery('')}>
   <div className="flex items-center gap-2"><input maxLength={120} value={query} onChange={e=>setQuery(e.target.value)} aria-label="Πελάτης, εργασία, έγγραφο ή ενότητα" placeholder="Πελάτης, εργασία, έγγραφο ή ενότητα"/><button className="button button-outline" onClick={()=>ref.current?.close()}>Κλείσιμο</button></div>
   <p role="status">{notice}</p>
   {hits.map((c,index)=><Link className="nav-link" onClick={()=>ref.current?.close()} key={index} href={destination(c)}><CitySymbol name="users"/>{c.name} · {({lead:'Lead',client:'Πελάτης',document:'Έγγραφο',payment:'Είσπραξη',agreement:'Συμφωνία'} as Record<string,string>)[c.kind]||labels[c.kind as ModuleSlug]||c.kind}</Link>)}
   {navigation.filter(m=>normalize(label(m)+' '+m.label).includes(normalize(term))).map(m=><Link key={m.slug} className="nav-link" onClick={()=>ref.current?.close()} href={'/'+m.slug}><CitySymbol name={icons[m.slug]}/>{label(m)}</Link>)}
  </dialog>
 </>
}
export function CityFrame({active,live,client,children}:{active:ModuleSlug;live:boolean;client:boolean;children:ReactNode}){
 useCityStream();
 useEffect(()=>{void registerCity().catch(()=>{})},[]);
 const revision=useLiveVersion('team leads bank office proposals agreements mydata settings invoices day');
 const [badges,badge]=useState<Record<string,number>>({});
 useEffect(()=>{let alive=true;async function refresh(){try{const r=await fetch('/api/city/office?view=counts',{cache:'no-store'});if(r.ok){const info=await r.json();if(alive)badge(info)}}catch{}}
 void refresh();const timer=setInterval(refresh,45000);window.addEventListener('city-refresh',refresh);return()=>{alive=false;clearInterval(timer);window.removeEventListener('city-refresh',refresh)}},[active,revision]);
 const [dark,setDark]=useState(false);
 const menu=useRef<HTMLDialogElement>(null);
 const current=modules.find(m=>m.slug===active)!;
 useEffect(()=>{try{setDark(localStorage.getItem('city-theme')==='dark')}catch{}},[]);
 function toggle(){setDark(!dark);try{localStorage.setItem('city-theme',dark?'light':'dark')}catch{}}
 const nav=<>
  <Link href="/home" className="identity" onClick={()=>menu.current?.close()}><CityMark/></Link>
  <div className="sidebar-nav">{Object.entries(groups).map(([group,title])=><nav key={group} aria-label={title}>
   <div className="nav-heading">{title}</div>
   {navigation.filter(m=>m.group===group).map(m=>m.slug==='projects'&&badges.projects>0?
     <div key={m.slug} className={'agreement-nav'+(active==='projects'?' selected':'')}>
       <Link className={'nav-link'+(active==='projects'?' selected':'')} aria-current={active==='projects'?'page':undefined}
         onClick={()=>menu.current?.close()} href="/projects"><CitySymbol name={icons.projects}/>{label(m)}</Link>
       <Link className="agreement-badge" title="Προβολή εκκρεμών συμφωνιών" aria-label={'Εκκρεμότητες συμφωνιών · '+badges.projects}
         href="/projects?agreements=pending" onClick={()=>{menu.current?.close();window.dispatchEvent(new Event('city-agreement-pending'))}}>
         <b className="badge badge-red">{badges.projects}</b>
       </Link>
     </div>:
     <Link key={m.slug} onClick={()=>menu.current?.close()} href={'/'+m.slug} aria-current={active===m.slug?'page':undefined} className={'nav-link'+(active===m.slug?' selected':'')}><CitySymbol name={icons[m.slug]}/>{label(m)} {badges[m.slug]>0&&<b className="badge badge-red">{badges[m.slug]}</b>}</Link>)}
   {group==='Overview'&&<button type="button" className="nav-link city-setup-link" onClick={()=>{menu.current?.close();window.dispatchEvent(new Event('city-devices'))}}>
     <CitySymbol name="download"/>Ειδοποιήσεις & εγκατάσταση
   </button>}
  </nav>)}</div>
 </>;
 return <div className={'shell city-ui'+(dark?' theme-dark':'')}>
  <aside className="sidebar">{nav}</aside>
  <dialog className="city-drawer" ref={menu} aria-label="Πλοήγηση"><button className="button button-outline" onClick={()=>menu.current?.close()}>Κλείσιμο</button>{nav}</dialog>
  <div className="page antialiased">
   <header className="toolbar">
    <button className="city-menu button-icon" aria-label="Μενού" onClick={()=>menu.current?.showModal()}><CitySymbol name="menu"/></button>
    <Finder/>
    <div className="toolbar-actions">
     <a className="city-backstage" href="https://backstage.iluma.gr" target="_blank" rel="noopener noreferrer">BackStage ↗</a>
     <CityInbox/>
     <button className="button-icon" onClick={toggle} aria-pressed={dark} aria-label="Σκούρο θέμα">{dark?'☀':'☾'}</button>
     <details className="city-profile"><summary><span className="avatar">IL</span><span>ILUMA Digital Agency</span><CitySymbol name="chevron-down" size={16}/></summary>
      <div className="grid gap-2"><Link className="nav-link" href="/security">Ασφάλεια · 2FA</Link>
      <button type="button" className="nav-link" onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');window.dispatchEvent(new Event('city-devices'))}}>Ειδοποιήσεις συσκευής</button>
      <Link className="nav-link" href="/settings">Ρυθμίσεις</Link>
      <a className="nav-link" href="https://backstage.iluma.gr" target="_blank" rel="noopener noreferrer">BackStage ↗</a>
      <button className="button button-outline" onClick={()=>{void disableCityPush().catch(()=>{}).then(()=>authClient.signOut()).then(()=>window.location.assign('/login'))}}>Έξοδος</button></div>
     </details>
    </div>
   </header>
   <main className="canvas">
    {!client&&<div className="headline"><div><h1>{label(current)}</h1>
     {active==='home'&&<p suppressHydrationWarning>{new Intl.DateTimeFormat('el-GR',{dateStyle:'full',timeZone:'Europe/Athens'}).format(new Date())}</p>}
     {!live&&<p>Προεπισκόπηση με ενδεικτικά δεδομένα</p>}</div>
     {active==='home'&&<Link className="button button-outline" href="/projects"><CitySymbol name="notebook-pen"/>Συμφωνίες</Link>}
    </div>}
    <DeviceSetup home={active==='home'}/>
    {active==='home'&&!!badges.proposals&&<Link className="button button-outline" href="/proposals">Νέες απαντήσεις προσφορών · {badges.proposals}</Link>}
    {active==='home'&&!!badges['bank-transfers']&&<Link className="button button-outline" href="/bank-transfers">Καταθέσεις προς έλεγχο · {badges['bank-transfers']}</Link>}
    {children}
   </main>
   <nav className="city-dock" aria-label="Γρήγορη πλοήγηση">
    {(['home','leads','clients','to-do'] as const).map((slug,i)=>
      <Link key={slug} href={'/'+slug} aria-current={active===slug?'page':undefined}>
        {slug==='leads'&&badges.leads>0&&<b className="badge badge-red">{badges.leads}</b>}
        <CitySymbol name={icons[slug]}/>{['Αρχική','Leads','Πελάτες','To Do'][i]}
      </Link>)}
    <button type="button" onClick={()=>menu.current?.showModal()}><CitySymbol name="menu"/>Μενού</button>
   </nav>
  </div>
 </div>
}

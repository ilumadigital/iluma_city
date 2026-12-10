'use client';
import Link from 'next/link';
import { CityAuthGate } from '@/components/city-auth-gate';
import { CityLeads } from '@/components/city-leads';
import { CityClients } from '@/components/city-clients';
import { CityFinanceOverview } from '@/components/city-financial-overview';
import { CitySubscriptions } from '@/components/city-subscriptions';
import { CityBankSubmissions } from '@/components/city-bank';
import { CityFinancial } from '@/components/city-financial';
import { CityClientPage } from '@/components/city-client-page';
import { CityMydataInvoices } from '@/components/city-mydata-invoices';
import { CitySettings } from '@/components/city-settings';
import { CityQuickLog } from '@/components/city-quick-log';
import { authClient } from '@/lib/auth-client';
import {useMemo,useState,type ReactNode} from 'react';
import {modules,type ModuleSlug} from '@/lib/modules';
import {initialCards,stageOrder,months,monthSeries,initialTasks,type Stage} from '@/lib/fixtures';

const liveModules: ModuleSlug[]=['home','calendar','leads','quick-log','projects','bank-transfers','monthly','renewals','clients'];
const euro=(value:number)=>new Intl.NumberFormat('el-GR',{style:'currency',currency:'EUR',maximumFractionDigits:0}).format(value);
function Badge({children,tone='neutral'}:{children:ReactNode;tone?:string}){return <span className={'badge badge-'+tone}>{children}</span>}
function Metric({label,value,detail,tone}:{label:string;value:string;detail?:string;tone?:string}){return <div className="metric"><span className="eyebrow">{label}</span><strong className={tone?'tone-'+tone:''}>{value}</strong>{detail&&<small>{detail}</small>}</div>}
function Panel({title,subtitle,children}:{title:string;subtitle?:string;children:ReactNode}){return <section className="panel"><header><h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}</header><div className="panel-body">{children}</div></section>}
export function Workspace({active,clientId,clientView}:{active:ModuleSlug;clientId?:string;clientView?:string}){
 return <CityAuthGate><WorkspaceContent active={active} clientId={clientId} clientView={clientView}/></CityAuthGate>;
}
function WorkspaceContent({active,clientId,clientView}:{active:ModuleSlug;clientId?:string;clientView?:string}){
 const [dark,setDark]=useState(false);
 const [cards,setCards]=useState(initialCards);
 const [tasks,setTasks]=useState(initialTasks);
 const [search,setSearch]=useState('');
 const current=modules.find(m=>m.slug===active)!;
 const matches=useMemo(()=>cards.filter(card=>(card.name+' '+card.service).toLowerCase().includes(search.toLowerCase())),[cards,search]);
 function moveCard(id:string,stage:Stage){setCards(rows=>rows.map(card=>card.id===id?{...card,stage}:card))}
 return <div className={dark?'shell theme-dark':'shell'}>
  <aside className="sidebar">
   <div className="identity"><span className="brand-symbol">✳</span><div><b>ILUMA CITY<span className="brand-dot">.</span></b><small>INTERNAL PLATFORM</small></div></div>
   <div className="sidebar-nav">{['Overview','Sales','Operations','Finance','System'].map(group=><nav key={group} aria-label={group}><div className="nav-heading">{group}</div>{modules.filter(m=>m.group===group).map(m=><Link key={m.slug} href={'/'+m.slug} className={'nav-link'+(active===m.slug?' selected':'')}><span className="nav-glyph">{m.icon}</span>{m.label}</Link>)}</nav>)}</div>
   <div className="profile"><span className="avatar">I</span><span>ILUMA DIGITAL<small>Phase 0 Preview</small></span></div>
  </aside>
  <div className="page"><header className="toolbar"><div className="breadcrumb">ILUMA <span>/</span> <b>{current.label}</b></div><div className="toolbar-actions"><Badge tone={liveModules.includes(active)?'green':'amber'}>{liveModules.includes(active)?'CRM · DATABASE':'PREVIEW · SAMPLE DATA'}</Badge><button className="button-icon" onClick={()=>setDark(!dark)} aria-label="Toggle dark mode">{dark?'☀':'☾'}</button><Link className="button button-outline" href="/security">🔐 2FA</Link><button className="button button-outline" type="button" onClick={() => { void authClient.signOut().then(() => { window.location.assign("/login"); }); }}>Έξοδος</button><a className="button button-outline" href="https://backstage.iluma.gr" target="_blank" rel="noopener noreferrer">↗ BackStage</a></div></header>
  <main className="canvas">
   {!clientId&&<div className="headline"><div><span className="eyebrow">ILUMA CITY / {current.group.toUpperCase()}</span><h1>{active==='home'?'Επισκόπηση':current.label}</h1><p>{liveModules.includes(active)?'Πραγματικά δεδομένα με ασφαλή αποθήκευση':'Original ILUMA interface · functional preview'}</p></div>{!liveModules.includes(active)&&<span className="date">V0.1</span>}</div>}
   {active==='home'&&<CityFinanceOverview/>}
   {active==='quick-log'&&<CityQuickLog/>}
   {active==='leads'&&<CityLeads/>}
   {active==='clients'&&(clientId?<CityClientPage id={clientId} initialView={clientView}/>:<CityClients/>)}
   {active==='projects'&&<Panel title="Οικονομικές συμφωνίες"><CityFinancial/></Panel>}
   {active==='bank-transfers'&&<Panel title="Έλεγχος τραπεζικών καταθέσεων"><CityBankSubmissions/></Panel>}
   {active==='invoices'&&<CityMydataInvoices/>}
   {active==='settings'&&<CitySettings/>}
   {active==='board'&&<><div className="metrics four"><Metric label="PIPELINE VALUE" value={euro(cards.reduce((a,c)=>a+c.amount,0))}/><Metric label="ACTIVE CARDS" value={String(cards.length)}/><Metric label="WAITING PAYMENT" value={euro(cards.filter(c=>c.stage==='Waiting payment').reduce((a,c)=>a+c.amount,0))} tone="red"/><Metric label="PAID" value={String(cards.filter(c=>c.stage==='Paid').length)} tone="green"/></div><div className="panel board-hint"><span>Drag cards between stages. Preview changes are not saved.</span><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search clients…" aria-label="Search board"/></div><div className="kanban">{stageOrder.map(stage=><div className="lane" key={stage} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const id=e.dataTransfer.getData('text/plain');if(id)moveCard(id,stage)}}><div className="lane-title"><b>{stage}</b><span>{matches.filter(c=>c.stage===stage).length}</span></div>{matches.filter(c=>c.stage===stage).map(card=><article key={card.id} className="job" draggable onDragStart={e=>e.dataTransfer.setData('text/plain',card.id)}><strong>{card.name}</strong><small>{card.service}</small><div className="job-meta"><b>{euro(card.amount)}</b><span>{card.due}</span></div>{card.priority&&<Badge tone="red">{card.priority}</Badge>}</article>)}</div>)}</div></>}
   {active==='calendar'&&<CityFinanceOverview calendarOnly/>}
   {active==='to-do'&&<Panel title="Tasks" subtitle="Try checking a task — session state is temporary"><div className="task-columns">{['Changes','Build','Pay now','General'].map(bucket=><div className="task-column" key={bucket}><h3>{bucket} <span>{tasks.filter(x=>x.bucket===bucket).length}</span></h3>{tasks.filter(x=>x.bucket===bucket).map(x=><label className={'task'+(x.done?' task-done':'')} key={x.id}><input type="checkbox" checked={x.done} onChange={()=>setTasks(rows=>rows.map(r=>r.id===x.id?{...r,done:!r.done}:r))}/><span>{x.title}</span><i className={'priority '+x.priority}/></label>)}</div>)}</div></Panel>}
   {active==='ideas'&&<Panel title="Idea board" subtitle="Someday → Next up → Doing → Done"><div className="task-columns">{[['Someday','Νέα landing page υπηρεσιών'],['Next up','Referral program'],['Doing','Template προσφορών'],['Done','Design component library']].map(([stage,idea])=><div className="task-column" key={stage}><h3>{stage}</h3><div className="idea">{idea}</div></div>)}</div></Panel>}
   {active==='callbacks'&&<><div className="metrics four"><Metric label="CALL FIRST" value="2"/><Metric label="WARM LEADS" value="4" tone="amber"/><Metric label="OVERDUE" value="1" tone="red"/><Metric label="SCHEDULED" value="7"/></div><div className="split"><Panel title="Warm leads" subtitle="People to contact soon"><div className="activity">Urban Lab <Badge tone="amber">Today</Badge></div><div className="activity">Origin Café <Badge>Next week</Badge></div></Panel><Panel title="Scheduled callbacks" subtitle="Ordered by due date"><div className="activity">North Studio <Badge tone="red">Overdue</Badge></div><div className="activity">Mosaic Works <Badge>26 Nov</Badge></div></Panel></div></>}
   {(active==='monthly'||active==='renewals')&&<CitySubscriptions key={active} mode={active}/>}
   {active==='remaining'&&<><div className="metrics four"><Metric label="TO COLLECT" value={euro(1810)} tone="red"/><Metric label="FOLLOW UP" value={euro(1230)}/><Metric label="OVERDUE" value={euro(580)} tone="red"/><Metric label="CLOSED" value={euro(810)} tone="green"/></div><Panel title="Remaining balances" subtitle="Partial payments, risk flags, payment events and write-offs are Phase 5"><div className="activity">Forma Architecture <Badge tone="red">320 € overdue</Badge></div><div className="activity">Urban Lab <Badge tone="amber">490 € partial</Badge></div><div className="activity">Atlas Clinic <Badge>1,000 € expected</Badge></div></Panel></>}
   {active==='year'&&<><div className="metrics four"><Metric label="2026 REVENUE" value={euro(76500)}/><Metric label="COLLECTED" value={euro(64300)} tone="green"/><Metric label="TO COLLECT" value={euro(12200)} tone="red"/><Metric label="EXPENSES" value={euro(20800)}/></div><Panel title="Year overview" subtitle="Fictional revenue series, not real financial information"><div className="bars">{monthSeries.map((v,i)=><div className="bar" key={i}><strong>{v?euro(v):'—'}</strong><div className="bar-track"><div style={{height:String(Math.max(2,v/10000*100))+'%'}}/></div><span>{months[i]}</span></div>)}</div></Panel></>}
   <footer className="footnote">ILUMA CITY · {liveModules.includes(active)?'CRM FOUNDATION':'PHASE 0 PREVIEW'} <span>{liveModules.includes(active)?'LIVE CRM · OTHER MODULES IN PREVIEW':'OTHER MODULES USE SAMPLE DATA'}</span></footer>
  </main>
 </div></div>;
}

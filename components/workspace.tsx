'use client';
import { CityFrame } from './city-frame';
import { CityAuthGate } from '@/components/city-auth-gate';
import type {ReactNode} from 'react';
import {OfficeSettings,InvoiceTasks} from './city-office';
import {type ModuleSlug} from '@/lib/modules';
import dynamic from 'next/dynamic';

function LoadingPanel() {
  return <section className="panel" role="status"><div className="panel-body">Φόρτωση…</div></section>;
}
const CityProposals = dynamic(() => import('./city-proposals').then(m => m.CityProposals), { loading: LoadingPanel });
const CityReport = dynamic(() => import('./city-report').then(m => m.CityReport), { loading: LoadingPanel });
const CityLeads = dynamic(() => import('@/components/city-leads').then(m => m.CityLeads), { loading: LoadingPanel });
const CityClients = dynamic(() => import('@/components/city-clients').then(m => m.CityClients), { loading: LoadingPanel });
const CityFinanceOverview = dynamic(() => import('@/components/city-financial-overview').then(m => m.CityFinanceOverview), { loading: LoadingPanel });
const CitySubscriptions = dynamic(() => import('@/components/city-subscriptions').then(m => m.CitySubscriptions), { loading: LoadingPanel });
const CityBankSubmissions = dynamic(() => import('@/components/city-bank').then(m => m.CityBankSubmissions), { loading: LoadingPanel });
const CityFinancial = dynamic(() => import('@/components/city-financial').then(m => m.CityFinancial), { loading: LoadingPanel });
const CityClientPage = dynamic(() => import('@/components/city-client-page').then(m => m.CityClientPage), { loading: LoadingPanel });
const CityMydataInvoices = dynamic(() => import('@/components/city-mydata-invoices').then(m => m.CityMydataInvoices), { loading: LoadingPanel });
const CitySettings = dynamic(() => import('@/components/city-settings').then(m => m.CitySettings), { loading: LoadingPanel });
const CityQuickLog = dynamic(() => import('@/components/city-quick-log').then(m => m.CityQuickLog), { loading: LoadingPanel });
const CityWork = dynamic(() => import('./city-work').then(m => m.CityWork), { loading: LoadingPanel });

const liveModules: ModuleSlug[]=['board','ideas','callbacks','to-do','home','calendar','leads','quick-log','proposals','projects','bank-transfers','monthly','renewals','clients','invoices','settings','remaining','year'];
function Panel({title,subtitle,children}:{title:string;subtitle?:string;children:ReactNode}){return <section className="panel"><header><h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}</header><div className="panel-body">{children}</div></section>}
export function Workspace({active,clientId,clientView}:{active:ModuleSlug;clientId?:string;clientView?:string}){
 return <CityAuthGate><WorkspaceContent active={active} clientId={clientId} clientView={clientView}/></CityAuthGate>;
}
function WorkspaceContent({active,clientId,clientView}:{active:ModuleSlug;clientId?:string;clientView?:string}){
 return <CityFrame active={active} live={liveModules.includes(active)} client={Boolean(clientId)}>
 {active==='to-do'&&<InvoiceTasks/>}{active==='home'&&<CityFinanceOverview/>}
   {active==='quick-log'&&<CityQuickLog/>}
   {active==='leads'&&<CityLeads/>}
   {active==='clients'&&(clientId?<CityClientPage id={clientId} initialView={clientView}/>:<CityClients/>)}
   {active==='proposals'&&<CityProposals/>}
   {active==='projects'&&<Panel title="Οικονομικές συμφωνίες"><CityFinancial/></Panel>}
   {active==='bank-transfers'&&<Panel title="Έλεγχος τραπεζικών καταθέσεων"><CityBankSubmissions/></Panel>}
   {active==='invoices'&&<CityMydataInvoices/>}
   {active==='settings'&&<><a className="button button-outline" href="/quick-log">Quick Logs</a><OfficeSettings/><CitySettings/></>}
   {['board','ideas','callbacks','to-do','calendar','home'].includes(active)&&<CityWork key={active} mode={active}/>}
   {active==='calendar'&&<CityFinanceOverview calendarOnly/>}
   {(active==='monthly'||active==='renewals')&&<CitySubscriptions key={active} mode={active}/>}
   {(active==='year'||active==='remaining')&&<CityReport key={active} mode={active}/>}
 </CityFrame>;
}

'use client';
import {CityProposals} from './city-proposals';
import { CityReport } from './city-report';
import { CityFrame } from './city-frame';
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
import {CityWork} from './city-work';
import type {ReactNode} from 'react';
import {type ModuleSlug} from '@/lib/modules';
const liveModules: ModuleSlug[]=['board','ideas','callbacks','to-do','home','calendar','leads','quick-log','projects','bank-transfers','monthly','renewals','clients','invoices','settings','remaining','year'];
function Panel({title,subtitle,children}:{title:string;subtitle?:string;children:ReactNode}){return <section className="panel"><header><h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}</header><div className="panel-body">{children}</div></section>}
export function Workspace({active,clientId,clientView}:{active:ModuleSlug;clientId?:string;clientView?:string}){
 return <CityAuthGate><WorkspaceContent active={active} clientId={clientId} clientView={clientView}/></CityAuthGate>;
}
function WorkspaceContent({active,clientId,clientView}:{active:ModuleSlug;clientId?:string;clientView?:string}){
 return <CityFrame active={active} live={liveModules.includes(active)} client={Boolean(clientId)}>
 {active==='home'&&<CityFinanceOverview/>}
   {active==='quick-log'&&<CityQuickLog/>}
   {active==='leads'&&<CityLeads/>}
   {active==='clients'&&(clientId?<CityClientPage id={clientId} initialView={clientView}/>:<CityClients/>)}
   {active==='projects'&&<CityProposals/>}
   {active==='projects'&&<Panel title="Οικονομικές συμφωνίες"><CityFinancial/></Panel>}
   {active==='bank-transfers'&&<Panel title="Έλεγχος τραπεζικών καταθέσεων"><CityBankSubmissions/></Panel>}
   {active==='invoices'&&<CityMydataInvoices/>}
   {active==='settings'&&<CitySettings/>}
   {['board','ideas','callbacks','to-do','calendar','home'].includes(active)&&<CityWork key={active} mode={active}/>}
   {active==='calendar'&&<CityFinanceOverview calendarOnly/>}
   {(active==='monthly'||active==='renewals')&&<CitySubscriptions key={active} mode={active}/>}
   {(active==='year'||active==='remaining')&&<CityReport key={active} mode={active}/>}
 </CityFrame>;
}

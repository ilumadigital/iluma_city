'use client';
import {InvoiceActions,type InvoiceFile} from './city-customer-documents';
import {useCityLive} from './city-live';
import {recentTransmission,athensDay} from '@/lib/city-live-fields';
import { fieldLabels, invoiceFields, syncRange, type FieldIssues } from '@/lib/mydata-diagnostics';
import { MydataSync } from './city-mydata-sync';

import { Suspense, useEffect, useState, useRef, type KeyboardEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { CityMydataIssuerSetting } from './city-mydata-issuer-setting';
import { CityInvoiceReceipts } from './city-invoice-receipts';
import { CityBatchReceipt } from './city-batch-receipt';
import { CityReceiptImport } from './city-receipt-import';
import { CityMydataReceivables } from './city-mydata-receivables';
import { CityMydataReminder } from './city-mydata-reminder';
import { receivedCents, type InvoiceReceipt, type InvoiceReceipts } from '@/lib/city-receipt-amounts';
import { uniqueBillingClients, billingVatKey, customerVatOptions, isBillableInvoice, isIssuedBy, mydataReceivableBalance, relateMydataCredits, selectIssuedInvoices, summarizeBilledInvoices, type BillingClient,
  type MydataSource, type PeriodInvoice } from '@/lib/mydata-client-matches';

type ReadStatus = {
  unreadable?: number; fields?: FieldIssues; identical?: number; conflicting?: number;
  complete: boolean; pages: number; skipped: number; error: string | null };
const syncTime=(value:string)=>new Date(value).toLocaleString('el-GR',{timeZone:'Europe/Athens',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
type Preview = {
  files:Record<string,InvoiceFile>;
  archive:{captured:string|null;next:string|null;notice:string};
  invoices: PeriodInvoice[];
  clients: BillingClient[];
  crossConflicts: number;
  sources: Record<MydataSource, ReadStatus>;
  issuer_vat:string|null;
  balancesComplete:boolean;
  asOf:string;
  receipts?:Record<string,InvoiceReceipts>;
};
const sourceLabels = { transmitted:'Δικές μας διαβιβάσεις', received:'Διαβιβάσεις τρίτων' };
const rowsPerPage = 30;
const amount = new Intl.NumberFormat('el-GR',{style:'currency',currency:'EUR'});

const presets = {
  recent:'Τελευταίες 30 ημέρες', month:'Τρέχων μήνας',
  previous:'Προηγούμενος μήνας', year:'Φέτος', archive:'Όλο το αρχείο', custom:'Άλλο διάστημα'
};
type Period = keyof typeof presets;
function presetRange(period: Exclude<Period,'custom'>) {
  const today = new Date();
  const day = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'})
    .format(today);
  const date = new Date(day+'T00:00:00Z');
  const iso = (value:Date)=>value.toISOString().slice(0,10);
  if (period==='archive') return {from:'0001-01-01',to:day};
  if (period==='month') return {from:day.slice(0,7)+'-01',to:day};
  if (period==='year') return {from:day.slice(0,4)+'-01-01',to:day};
  if (period==='previous') {
    const year=date.getUTCFullYear(), month=date.getUTCMonth();
    return {from:iso(new Date(Date.UTC(year,month-1,1))),to:iso(new Date(Date.UTC(year,month,0)))};
  }
  date.setUTCDate(date.getUTCDate()-29);
  return {from:iso(date),to:day};
}

function greekVat(value: string) {
  const vat = value.toUpperCase().replace(/\s/g,'').replace(/^(EL|GR)/,'');
  return /^\d{9}$/.test(vat) && vat !== '000000000' ? vat : '';
}

export function CityMydataInvoices() {
  return <Suspense fallback={<p role="status">Ανάκτηση παραστατικών…</p>}><InvoiceRoute /></Suspense>;
}

function InvoiceRoute() {
  const clientId = useSearchParams()?.get('client')??'';
  return <InvoiceList key={clientId} clientId={clientId}/>;
}

function formatCents(cents: bigint) {
  const hundred = BigInt(100);
  const whole = cents/hundred;
  const fraction = String((cents<BigInt(0)?-cents:cents)%hundred).padStart(2,'0');
  return amount.formatToParts(whole===BigInt(0)&&cents<BigInt(0)?-0:whole)
    .map(part=>part.type==='fraction'?fraction:part.value).join('');
}

function InvoiceList({clientId}:{clientId:string}) {
  const [view,setView] = useState<MydataSource|'receivables'>('transmitted');
  const expenses = view === 'received';
  const [supplier,setSupplier] = useState('');
  const [openOnly,setOpenOnly] = useState(false);
  const [period,setPeriod] = useState<Period>('recent');
  const [range,setRange] = useState(()=>presetRange('recent'));
  const [custom,setCustom] = useState(range);
  const [query,setQuery] = useState('');
  const [followLink,setFollowLink] = useState(Boolean(clientId));
  const [selection,setSelection] = useState<BillingClient|null>(null);
  const [open,setOpen] = useState(false);
  const [active,setActive] = useState(-1);
  const [missingOnly,showMissing]=useState(false);
  const [page,setPage] = useState(0);
  const soft=useRef(false);
  // A reconnect broadcasts to every topic. Refresh the workspace once, keeping the selected tab.
  useCityLive('day mydata clients receipts',()=>{
    if (period!=='custom') {
      const current = presetRange(period);
      if (current.from!==range.from || current.to!==range.to) {
        setRange(current);
        return;
      }
    }
    soft.current=true;
    setVersion(n=>n+1);
  });
  const [version,setVersion] = useState(0);
  const [data,setData] = useState<Preview|null>(null);
  const [busy,setBusy] = useState(true);
  const [error,setError] = useState('');
  const [importNotice,setImportNotice] = useState('');
  const linkedClient = followLink ? data?.clients.find(client=>client.id===clientId) : undefined;
  const invalidLink = Boolean(data && followLink && !linkedClient);
  const typed = linkedClient?.name ?? query;
  const manualVat = greekVat(query);
  const options = customerVatOptions(data?.clients ?? [],typed);
  const exact = manualVat ? options.filter(({client})=>client.vat_country==='GR' && client.vat_number===manualVat) : [];
  const buyer = linkedClient ?? selection ?? (manualVat ? exact[0]?.client ??
    {id:'manual',name:manualVat,vat_country:'GR',vat_number:manualVat} : null);
  const choices = options.slice(0,12);
  const selectedClient = linkedClient ?? selection ?? exact[0]?.client;
  const receivableClientIds = selectedClient
    ? new Set([selectedClient.id])
    : typed.trim() ? new Set(options.map(({client})=>client.id)) : null;
  const bySource: Record<MydataSource,PeriodInvoice[]> = {transmitted:[], received:[]};
  for (const invoice of data?.invoices ?? []) bySource[invoice.source].push(invoice);
  const search = supplier.trim().toLocaleUpperCase('el-GR');
  const filtering = !expenses && Boolean(data?.issuer_vat && buyer);
  const rows = expenses ? bySource.received.filter(row=>!search ||
    [row.issuer_name,row.issuer_vat,row.mark].some(v=>v?.toLocaleUpperCase('el-GR').includes(search))).reverse()
    : data && !invalidLink && !(buyer && !data.issuer_vat) ? (buyer && data.issuer_vat
      ? selectIssuedInvoices(bySource.transmitted,data.issuer_vat,buyer) : bySource.transmitted).slice().reverse() : [];
  const needsPdf=(row:PeriodInvoice)=>!!data?.issuer_vat&&isIssuedBy(row,data.issuer_vat)&&!row.cancelled_by_mark&&!data.files?.[row.mark];
  const visibleRows=!expenses&&missingOnly ? rows.filter(needsPdf):rows;
  const shownRows = filtering&&openOnly ? visibleRows.filter(row=>isBillableInvoice(row)&&row.issue_date<=(data?.asOf??'')&&
    mydataReceivableBalance(row,data?.receipts?.[row.mark],data?.asOf??'')!==BigInt(0)) : visibleRows;
  const visiblePage = Math.min(page,Math.max(0,Math.ceil(shownRows.length/rowsPerPage)-1));
  const clientsByVat = uniqueBillingClients(data?.clients??[]);
  const importBuyers=new Map(bySource.transmitted.flatMap(invoice=>{
    if (!data?.receipts?.[invoice.mark] || !invoice.counterpart_country || !invoice.counterpart_vat) return [];
    const client=clientsByVat.get(billingVatKey(invoice.counterpart_country,invoice.counterpart_vat));
    return client?[[invoice.mark,client.name] as const]:[];
  }));
  const complete = Boolean(data && !data.crossConflicts && Object.values(data.sources).every(source=>source.complete && source.skipped===0));
  const totals = filtering && complete ? summarizeBilledInvoices(rows) : null;
  const related = relateMydataCredits(rows,data?.issuer_vat??'');
  const forReview=[...related.credits.values()].filter(credit=>credit.status==='review').length;
  const eligible = filtering ? [...rows].reverse().flatMap(row=>{
    const ledger=data?.receipts?.[row.mark];
    if (!ledger?.token||ledger.creditReview||ledger.collectibleCents===null||row.issue_date>data!.asOf||!isBillableInvoice(row)) return [];
    const balance=BigInt(ledger.collectibleCents)-receivedCents(ledger.entries);
    if (balance<=BigInt(0)) return [];
    const label=[row.series,row.serial].filter(Boolean).join(' / ')||'ΜΑΡΚ '+row.mark;
    return [{mark:row.mark,label,date:row.issue_date,balance,token:ledger.token}];
  }) : [];
  const requiresReview=rows.some(row=>{
    if(!isBillableInvoice(row)||!data||row.issue_date>data.asOf)return false;
    const ledger=data.receipts?.[row.mark];
    const balance=mydataReceivableBalance(row,ledger,data.asOf);
    return balance===null||balance<BigInt(0)||(!ledger?.token&&balance>BigInt(0))||
      ledger?.entries.some(entry=>!entry.voided&&entry.received_on>data.asOf);
  });
  const reminder = !requiresReview&&!forReview&&complete&&data?.balancesComplete&&eligible.length
    ? ['Καλησπέρα σας,','',
      'Σύμφωνα με τις καταχωρίσεις μας, εκκρεμεί το παρακάτω υπόλοιπο για τα εξής τιμολόγια.',
      ...eligible.map(item=>'• '+item.label+' ('+item.date.split('-').reverse().join('/')+', ΜΑΡΚ '+item.mark+') — '+formatCents(item.balance)),
      '',
      'Σύνολο '+formatCents(eligible.reduce((sum,item)=>sum+item.balance,BigInt(0))),
      'Αν έχετε ήδη πραγματοποιήσει την πληρωμή, παρακαλούμε ενημερώστε μας.',
      '',
      'Ευχαριστούμε.'].join('\n') : '';
  const receiptsSummary = {received:BigInt(0),remaining:BigInt(0),known:0,review:0};
  if (filtering) {
    for (const row of rows) {
      const ledger=data?.receipts?.[row.mark];
      if (!ledger) continue;
      const paid=receivedCents(ledger.entries);
      receiptsSummary.received+=paid;
      const collectible=ledger.collectibleCents===null ? null : BigInt(ledger.collectibleCents);
      if (ledger.creditReview || (collectible!==null && paid>collectible)) receiptsSummary.review++;
      if (collectible===null) continue;
      receiptsSummary.known++;
      if (collectible>paid) receiptsSummary.remaining+=collectible-paid;
    }
  }

  useEffect(()=>{
    const controller = new AbortController();
    setError('');
    if(!soft.current){setBusy(true);setData(null);setPage(0)}
    soft.current=false;
    async function read() {
      try {
        const query = new URLSearchParams({...range,view:'period'});
        const response = await fetch('/api/city/mydata/preview?'+query.toString(),
          {credentials:'same-origin',cache:'no-store',signal:controller.signal});
        const result = await response.json() as Preview & {
          error?:string;code?:string;aade_http_status?:number;aade_business_error_code?:string;aade_xml_root_element?:string
        };
        if (!response.ok) {
          const detail = [result.code,result.aade_http_status && 'ΑΑΔΕ HTTP '+result.aade_http_status,
            result.aade_business_error_code,result.aade_xml_root_element && 'XML '+result.aade_xml_root_element]
            .filter(Boolean).join(' · ');
          throw new Error((result.error||'Η ανάκτηση απέτυχε.')+(detail?' ('+detail+')':''));
        }
        if (!controller.signal.aborted) setData(result);
      } catch (caught) {
        if (!controller.signal.aborted) setError(caught instanceof Error?caught.message:'Σφάλμα ανάγνωσης');
      } finally {if (!controller.signal.aborted) setBusy(false);}
    }
    void read();
    return ()=>controller.abort();
  },[range,version]);

  // Refresh short-lived receipt tokens locally, preserving forms and the selected customer.
  useEffect(()=>{
    if(!data) return;
    const update=()=>{soft.current=true;setVersion(n=>n+1)};
    const delay=data.archive.next?Math.min(600000,Math.max(5000,Date.parse(data.archive.next)-Date.now()+1500)):60000;
    const timer=setTimeout(update,delay);
    const resume=()=>{if(!document.hidden) update()};
    document.addEventListener('visibilitychange',resume);
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',resume)};
  },[data,version]);

  function clearClient() {
    setOpenOnly(false);
    setFollowLink(false);
    setSelection(null);
    setQuery('');
    setOpen(false);
    setActive(-1);
    setPage(0);
  }

  function choose(client:BillingClient) {
    setOpenOnly(false);
    setFollowLink(false);
    setSelection(client);setQuery(client.name);setOpen(false);setActive(-1);setPage(0);
  }

  function applyReceipts(entries:Record<string,InvoiceReceipt[]>) {
    setData(current=>{
      if (!current?.receipts) return current;
      const receipts={...current.receipts};
      for (const [mark,list] of Object.entries(entries)) {
        if (receipts[mark]) receipts[mark]={...receipts[mark],entries:list};
      }
      return {...current,receipts};
    });
  }

  function searchKey(event:KeyboardEvent<HTMLInputElement>) {
    if (event.key==='Escape') {setOpen(false);setActive(-1);}
    if (event.key==='ArrowDown' || event.key==='ArrowUp') {
      event.preventDefault();setOpen(true);
      const delta=event.key==='ArrowDown'?1:-1;
      setActive(index=>Math.max(0,Math.min(choices.length-1,index+delta)));
    }
    if (event.key==='Enter' && open && choices[active]) {
      event.preventDefault();choose(choices[active].client);
    }
  }

  return <section className="panel">
    <header><h2>ΑΑΔΕ myDATA</h2></header>
    <div className="panel-body">
      <div className="mydata-views" role="group" aria-label="Προβολή myDATA">
        {(['transmitted','received','receivables'] as const).map(item=>
          <button key={item} type="button" aria-pressed={view===item} onClick={()=>{
            if(view===item)return;
            setOpen(false);
            setPage(0);
            setView(item);
          }}>
            {item==='transmitted'?'Έσοδα':item==='received'?'Έξοδα':'Εκκρεμείς εισπράξεις'}
            {data&&item!=='receivables'&&data.sources[item].complete&&<span>{bySource[item].length}</span>}
          </button>)}
      </div>
      {!clientId&&<div hidden={expenses}><MydataSync onInspect={attempt=>{
        const dates = syncRange(attempt);
        clearClient();
        setView('transmitted');
        setPeriod('custom');
        setCustom(dates);
        setRange(dates);
      }}/></div>}
      <div style={{display:'flex',gap:12,alignItems:'flex-end',flexWrap:'wrap'}}>
        <label>Περίοδος
          <select value={period} onChange={event=>{
            const selected=event.target.value as Period;
            setPeriod(selected);
            if (selected==='custom') setCustom(range);
            else setRange(presetRange(selected));
          }} style={{display:'block',padding:10}}>
            {Object.entries(presets).map(([id,label])=><option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {expenses ? <label className="mydata-supplier">Προμηθευτής ή ΜΑΡΚ
          <input type="search" value={supplier} placeholder="Επωνυμία, ΑΦΜ ή ΜΑΡΚ"
            onChange={event=>{setSupplier(event.target.value);setPage(0)}}/>
        </label> : <div style={{position:'relative',width:'min(300px,100%)',minWidth:0}}>
          <label htmlFor="invoice-client-search" style={{display:'block'}}>Πελάτης</label>
          <div style={{display:'flex',gap:6}}>
            <input id="invoice-client-search" role="combobox" aria-autocomplete="list"
              aria-expanded={open&&choices.length>0} aria-controls="invoice-client-results"
              aria-activedescendant={open&&choices[active]?'invoice-option-'+active:undefined}
              placeholder="Όνομα ή ΑΦΜ" value={typed} maxLength={200} disabled={!data}
              onFocus={()=>setOpen(true)} onBlur={()=>{setOpen(false);setActive(-1);}}
              onChange={event=>{setOpenOnly(false);setFollowLink(false);setQuery(event.target.value);setSelection(null);setOpen(true);setActive(-1);setPage(0);}}
              onKeyDown={searchKey} style={{padding:10,flex:1,minWidth:0}}/>
            {(typed||invalidLink)&&<button type="button" className="button button-outline" aria-label="Καθαρισμός πελάτη"
              onClick={clearClient}>×</button>}
          </div>
          <ul id="invoice-client-results" role="listbox" aria-label="Πελάτες" hidden={!open||!choices.length}
            style={{position:'absolute',top:'100%',left:0,right:0,zIndex:4,margin:0,padding:4,listStyle:'none',
              maxHeight:290,overflow:'auto',background:'Canvas',color:'CanvasText',border:'1px solid #8886',borderRadius:8}}>
            {choices.map(({client,difference},index)=><li key={client.id} id={'invoice-option-'+index}
              role="option" aria-selected={active===index}
              onPointerDown={event=>event.preventDefault()} onClick={()=>choose(client)}
              style={{padding:'8px 10px',cursor:'pointer',background:active===index?'#679f8c30':undefined}}>
              <strong>{client.name}</strong><br/><small>{client.vat_country}{client.vat_number}
                {difference>0&&' · '+difference+' ψηφία διαφορά'}</small>
            </li>)}
          </ul>
        </div>}
        <button type="button" className="button button-outline" disabled={busy}
          title="Ανανέωση από τα αποθηκευμένα παραστατικά. Έλεγχος στην ΑΑΔΕ ανά 30 λεπτά."
          onClick={()=>{soft.current=true;setVersion(value=>value+1)}}>Ανανέωση</button>
      </div>
      {period==='custom'&&<form onSubmit={event=>{event.preventDefault();setRange(custom);}}
        style={{display:'flex',gap:12,alignItems:'flex-end',flexWrap:'wrap',marginTop:12}}>
        <label>Από<input required type="date" value={custom.from}
          onChange={event=>setCustom({...custom,from:event.target.value})} style={{display:'block',padding:9}}/></label>
        <label>Έως<input required type="date" min={custom.from||undefined} value={custom.to}
          onChange={event=>setCustom({...custom,to:event.target.value})} style={{display:'block',padding:9}}/></label>
        <button className="button button-green" disabled={!custom.from||!custom.to||custom.from>custom.to}>Εφαρμογή</button>
      </form>}
      {busy&&<p role="status">Ανάκτηση παραστατικών…</p>}
      {error&&<p role="alert">{error}</p>}
      {!expenses&&importNotice&&<p role="status">{importNotice}</p>}
      {data&&<>
        <div className="mydata-freshness" role="status">
          {data.archive.captured&&<span>Αποθηκευμένα στο CRM · {syncTime(data.archive.captured)}</span>}
          {data.archive.notice&&<span>{data.archive.notice}</span>}
          {data.archive.next&&<span>Επόμενος έλεγχος από {syncTime(data.archive.next)}</span>}
        </div>
        {(['transmitted','received'] as const).map(source=>{
          const status = data.sources[source];
          if (!status.skipped && !status.identical) return null;
          const fields = invoiceFields.filter(key=>status.fields?.[key])
            .map(key=>fieldLabels[key]+' ('+status.fields?.[key]+')');
          return <div key={source} role="status" style={{marginBlock:12}}>
            <strong>{sourceLabels[source]} · {range.from} – {range.to}</strong>
            {!status.complete && <div>{status.error ?? 'Μερική ανάκτηση. Δοκίμασε μικρότερο διάστημα.'}</div>}
            {!!status.unreadable && <div>Μη αναγνώσιμα παραστατικά ({status.unreadable}).
              {' '}Πεδία που λείπουν ή δεν αναγνωρίζονται — {fields.join(' · ')}</div>}
            {!!status.conflicting && <div>Διαφορετικά στοιχεία για το ίδιο ΜΑΡΚ ({status.conflicting}).</div>}
            {!!status.identical && <div>Πανομοιότυπες επαναλήψεις ({status.identical}). Κάθε παραστατικό μετρά μία φορά.</div>}
          </div>;
        })}
        {!!data.crossConflicts && <p role="status">Διαφορές για το ίδιο ΜΑΡΚ μεταξύ διαβιβασθέντων και ληφθέντων ({data.crossConflicts}).</p>}
        {!expenses&&query.trim()&&!buyer&&!options.length&&<p role="status">Δεν βρέθηκε πελάτης.</p>}
        {!expenses&&invalidLink&&<p role="status">Ο πελάτης δεν είναι διαθέσιμος ή δεν έχει ΑΦΜ τιμολόγησης.</p>}
        {!expenses&&!invalidLink&&!data.issuer_vat&&<div style={{marginTop:12}}>
          <p>Όρισε μία φορά το ΑΦΜ της εταιρείας σου για να συνδεθούν τα εξερχόμενα με πελάτες.</p>
          <CityMydataIssuerSetting onSaved={()=>setVersion(value=>value+1)}/>
        </div>}
        {view==='receivables'&&data.issuer_vat&&!invalidLink&&
          <CityMydataReceivables invoices={data.invoices} issuer={data.issuer_vat} asOf={data.asOf}
            clientsByVat={clientsByVat} receipts={data.receipts??{}} clientIds={receivableClientIds}
            partial={!complete||!data.balancesComplete} from={range.from} to={range.to} formatCents={formatCents}
            onOpenClient={client=>{choose(client);setOpenOnly(true);setView('transmitted');}}/>}
        {view!=='receivables'&&<>
        {!expenses&&!invalidLink&&data.issuer_vat&&data.receipts&&<CityReceiptImport receipts={data.receipts} buyers={importBuyers} onImported={count=>{
          setImportNotice('Καταχωρίστηκαν '+count+' εισπράξεις.');
          setVersion(value=>value+1);
        }}/>}
        {totals&&totals.count>0&&<div className="metrics"
          style={{marginTop:16,gridTemplateColumns:'repeat(auto-fit,minmax(min(150px,100%),1fr))'}}>
          <div className="metric"><span className="eyebrow">ΚΑΘΑΡΗ ΑΞΙΑ</span><strong>{formatCents(totals.net)}</strong></div>
          <div className="metric"><span className="eyebrow">ΦΠΑ</span><strong>{formatCents(totals.vat)}</strong></div>
          <div className="metric"><span className="eyebrow">ΤΙΜΟΛΟΓΗΘΗΚΕ</span><strong>{formatCents(totals.gross)}</strong></div>
        </div>}
        {filtering&&!complete&&<p role="status">Τα σύνολα θα εμφανιστούν όταν η ανάκτηση επιστρέψει πλήρη και αναγνώσιμα στοιχεία.</p>}
        {totals&&totals.count>0&&<p><small>Συνήθη τιμολόγια πώλησης και υπηρεσιών μείον πιστωτικά, εκτός ακυρωμένων.</small></p>}
        {filtering&&(receiptsSummary.known>0||receiptsSummary.received>BigInt(0)||receiptsSummary.review>0)&&<p>
          <strong>Καταχωρισμένες εισπράξεις {formatCents(receiptsSummary.received)}</strong>
          {receiptsSummary.known>0&&' · '+(receiptsSummary.review>0?'Υπόλοιπο ελεγμένων τιμολογίων ':'Υπόλοιπο ')+
            formatCents(receiptsSummary.remaining)+' έως '+data.asOf.split('-').reverse().join('/')}
          {receiptsSummary.review>0&&' · Προς έλεγχο '+receiptsSummary.review+' τιμολόγια'}
        </p>}
        {filtering&&!data.balancesComplete&&<p role="status">
          Ο συγχρονισμός του πλήρους ιστορικού εκκρεμεί.
        </p>}
        {forReview>0&&<p role="status">Πιστωτικά για έλεγχο στην περίοδο {forReview}.</p>}
        {filtering&&buyer&&<CityBatchReceipt key={buyer.id+range.from+range.to}
          invoices={eligible} onSaved={applyReceipts}/>}
        {reminder&&<CityMydataReminder key={buyer?.id} text={reminder}/>}
        {filtering&&<label style={{display:'inline-flex',gap:6,marginTop:8}}>
          <input type="checkbox" checked={openOnly} onChange={event=>{setOpenOnly(event.target.checked);setPage(0);}}/>
          Μόνο εκκρεμή και προς έλεγχο
        </label>}
        {!expenses&&data.issuer_vat&&<button className="button button-outline cd-filter" aria-pressed={missingOnly}
          onClick={()=>{showMissing(!missingOnly);setPage(0)}}>{missingOnly?'✓ ':''}Missing PDF · {rows.filter(needsPdf).length}</button>}
        <p role="status"><strong>{sourceLabels[view]}</strong> · {shownRows.length} {filtering?'παραστατικά προς τον επιλεγμένο λήπτη':'παραστατικά περιόδου'}</p>
        <div className="scroll-x" style={{marginTop:12}}>
          <table>
            <thead><tr><th>Ημερομηνία</th><th>Παραστατικό</th><th>Εκδότης</th><th>Λήπτης</th>{!expenses&&<th>Πελάτης CRM</th>}
              <th>Καθαρή</th><th>ΦΠΑ</th><th>Σύνολο</th><th>ΜΑΡΚ</th>{filtering&&<th>Εισπράξεις</th>}{!expenses&&<th>Έγγραφο</th>}</tr></thead>
            <tbody>{shownRows.length ? shownRows.slice(visiblePage*rowsPerPage,(visiblePage+1)*rowsPerPage).map(item=>{
              const issued = Boolean(data.issuer_vat&&isIssuedBy(item,data.issuer_vat));
              const client = issued&&item.counterpart_country&&item.counterpart_vat
                ? clientsByVat.get(billingVatKey(item.counterpart_country,item.counterpart_vat)) : undefined;
              const credit = related.credits.get(item.mark);
              const credits = data.receipts?.[item.mark]?.creditMarks ?? related.creditsByInvoice.get(item.mark)?.map(row=>row.mark) ?? [];
              const available=!expenses&&issued&&!item.cancelled_by_mark;
              const pdf=data.files?.[item.mark];
              return <tr key={item.mark}>
              <td className="cd-date" data-label="Ημερομηνία">{item.issue_date.split('-').reverse().join('/')}
                {available&&<span className="cd-flags">
                  {recentTransmission(item,athensDay(new Date()))&&<b className="badge badge-red">NEW</b>}
                  {!pdf&&<b className="badge">Missing PDF</b>}
                </span>}
              </td>
              <td data-label="Παραστατικό">{item.invoice_type} · {[item.series,item.serial].filter(Boolean).join(' / ')||'—'}
                {['5.1','5.2'].includes(item.invoice_type)&&<small> · Πιστωτικό</small>}
                {item.cancelled_by_mark&&<small> · Ακυρωμένο</small>}
                {credit?.status==='linked'&&<small style={{display:'block'}}>Αρχικό ΜΑΡΚ {credit.invoices[0].mark}</small>}
                {credit?.status==='review'&&<small style={{display:'block'}}>
                  {item.invoice_type==='5.2'?'Μη συσχετιζόμενο · Για έλεγχο':'Συσχέτιση για έλεγχο'}
                  {Boolean(item.related_marks?.length)&&' · Αναφορές ΜΑΡΚ '+item.related_marks.join(', ')}
                </small>}
                {credits.length>0&&<small style={{display:'block'}}>Πιστωτικά ΜΑΡΚ {credits.join(', ')}</small>}
              </td>
              <td data-label="Εκδότης">{item.issuer_name&&<div>{item.issuer_name}</div>}{[item.issuer_country,item.issuer_vat].filter(Boolean).join(' ')}</td>
              <td data-label="Λήπτης">{item.counterpart_name&&<div>{item.counterpart_name}</div>}
                {[item.counterpart_country,item.counterpart_vat].filter(Boolean).join(' ')||'—'}</td>
              {!expenses&&<td data-label="Πελάτης CRM">{client ? <>
                <Link href={'/invoices?client='+encodeURIComponent(client.id)}>{client.name}</Link>
                <small style={{display:'block'}}><Link href={'/clients/'+client.id+'?view=details'}>Στοιχεία επικοινωνίας</Link></small>
              </>
                : issued ? 'Χωρίς αντιστοίχιση' : '—'}</td>}
              <td data-label="Καθαρή">{amount.format(Number(item.net))}</td><td data-label="ΦΠΑ">{amount.format(Number(item.vat))}</td>
              <td data-label="Σύνολο"><b>{amount.format(Number(item.gross))}</b></td><td data-label="ΜΑΡΚ">{item.mark}</td>
              {filtering&&<td data-label="Εισπράξεις">{data.receipts?.[item.mark] ?
                <CityInvoiceReceipts mark={item.mark} receipts={data.receipts[item.mark]}
                  onSaved={applyReceipts}/> : '—'}</td>}
              {available&&<td data-label="Ενέργειες">
                <InvoiceActions key={item.mark+'-'+(pdf?.version||'')} mark={item.mark} day={item.issue_date} file={pdf} client={client}
                  onFile={next=>setData(d=>d&&({...d,files:{...d.files,[item.mark]:next}}))}
                  onEmail={address=>{if(address&&client)setData(d=>d&&({...d,clients:d.clients.map(c=>c.id===client.id?{...c,email:address}:c)}))}}/>
              </td>}
            </tr>;}) : <tr><td colSpan={expenses?8:filtering?11:10}>{!expenses&&missingOnly ? 'Δεν βρέθηκαν παραστατικά χωρίς PDF με αυτά τα κριτήρια.' : !data.sources[view].complete ? 'Η ανάκτηση δεν ολοκληρώθηκε.'
              : expenses ? search ? 'Δεν βρέθηκαν έξοδα με αυτά τα κριτήρια.' : 'Δεν υπάρχουν έξοδα για αυτό το διάστημα.'
              : invalidLink || (buyer&&!data.issuer_vat) ? '—' : filtering
              ? openOnly ? 'Δεν υπάρχουν εκκρεμή τιμολόγια ή τιμολόγια προς έλεγχο.'
                : 'Δεν βρέθηκαν παραστατικά από το δικό σου ΑΦΜ προς το επιλεγμένο ΑΦΜ λήπτη.'
              : 'Δεν υπάρχουν έσοδα για αυτό το διάστημα.'}</td></tr>}</tbody>
          </table>
        </div>
        {shownRows.length>rowsPerPage&&<div aria-label="Σελίδες αποτελεσμάτων" style={{display:'flex',gap:12,alignItems:'center',marginTop:12}}>
          <button type="button" className="button button-outline" disabled={visiblePage===0}
            onClick={()=>setPage(visiblePage-1)}>Προηγούμενη</button>
          <span>{visiblePage+1} / {Math.ceil(shownRows.length/rowsPerPage)}</span>
          <button type="button" className="button button-outline" disabled={(visiblePage+1)*rowsPerPage>=shownRows.length}
            onClick={()=>setPage(visiblePage+1)}>Επόμενη</button>
        </div>}
        </>}
      </>}
    </div>
  </section>;
}

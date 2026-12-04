'use client';

import { useState, type FormEvent } from 'react';
import { customerVatOptions, selectIssuedInvoices, type BillingClient,
  type MydataSource, type PeriodInvoice } from '@/lib/mydata-client-matches';

type ReadStatus = { complete: boolean; pages: number; skipped: number; error: string | null };
type Preview = {
  invoices: PeriodInvoice[];
  clients: BillingClient[];
  sources: Record<MydataSource, ReadStatus>;
};
const sourceLabels = { transmitted:'Δικές μας διαβιβάσεις', received:'Διαβιβάσεις τρίτων' };
const rowsPerPage = 30;
const amount = new Intl.NumberFormat('el-GR',{style:'currency',currency:'EUR'});

function isoDay(offset: number) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0,10);
}

function greekVat(value: string) {
  const vat = value.toUpperCase().replace(/\s/g,'').replace(/^(EL|GR)/,'');
  return /^\d{9}$/.test(vat) && vat !== '000000000' ? vat : '';
}

export function CityMydataInvoices() {
  const [from,setFrom] = useState(()=>isoDay(-30));
  const [to,setTo] = useState(()=>isoDay(0));
  const [issuer,setIssuer] = useState('');
  const [inputVat,setInputVat] = useState('');
  const [selection,setSelection] = useState('');
  const [page,setPage] = useState(0);
  const [data,setData] = useState<Preview|null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const ownVat = greekVat(issuer);
  const manualVat = greekVat(inputVat);
  const options = customerVatOptions(data?.clients ?? [],inputVat);
  const selectedClient = data?.clients.find(client=>client.id===selection);
  const buyer = selection==='vat' && manualVat
    ? {vat_country:'GR',vat_number:manualVat} : selectedClient;
  const filtering = Boolean(buyer && ownVat);
  const rows = data ? (buyer && ownVat ? selectIssuedInvoices(data.invoices,ownVat,buyer) : data.invoices) : [];

  async function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !from || !to || from > to) return;
    setBusy(true);setError('');setData(null);setPage(0);setSelection('');setInputVat('');
    try {
      const query = new URLSearchParams({from,to,view:'period'});
      const response = await fetch('/api/city/mydata/preview?'+query.toString(),
        {method:'GET',credentials:'same-origin',cache:'no-store'});
      const result = await response.json() as Preview & {
        error?:string;code?:string;aade_http_status?:number;aade_business_error_code?:string;aade_xml_root_element?:string
      };
      if (!response.ok) {
        const detail = [result.code,result.aade_http_status && 'ΑΑΔΕ HTTP '+result.aade_http_status,
          result.aade_business_error_code,result.aade_xml_root_element && 'XML '+result.aade_xml_root_element]
          .filter(Boolean).join(' · ');
        throw new Error((result.error||'Η ανάκτηση απέτυχε.')+(detail?' ('+detail+')':''));
      }
      setData(result);
    } catch (caught) {
      setError(caught instanceof Error?caught.message:'Σφάλμα ανάγνωσης');
    } finally {setBusy(false);}
  }

  return <section className="panel">
    <header><h2>ΑΑΔΕ myDATA · Παραστατικά περιόδου</h2>
      <p>Δες τις διαβιβάσεις της περιόδου και φίλτραρε τα παραστατικά που εξέδωσες προς πελάτη.</p>
    </header>
    <div className="panel-body">
      <form onSubmit={check} style={{display:'flex',gap:12,alignItems:'flex-end',flexWrap:'wrap'}}>
        <label>Από
          <input type="date" required value={from} disabled={busy}
            onChange={event=>{setFrom(event.target.value);setData(null);setError('');}}
            style={{display:'block',padding:10}}/>
        </label>
        <label>Έως
          <input type="date" required value={to} min={from||undefined} disabled={busy}
            onChange={event=>{setTo(event.target.value);setData(null);setError('');}}
            style={{display:'block',padding:10}}/>
        </label>
        <button className="button button-green" disabled={busy||!from||!to||from>to}>
          {busy?'Ανάκτηση…':'Ανάγνωση myDATA'}
        </button>
      </form>
      {error&&<p role="alert">{error}</p>}
      {data&&<>
        {(['transmitted','received'] as const).map(source=>{
          const status = data.sources[source];
          return !status.complete && <p key={source} role="status">
            {sourceLabels[source]} · {status.error ?? 'Μερική ανάκτηση. Μικρότερο διάστημα μπορεί να εμφανίσει περισσότερα παραστατικά.'}
          </p>;
        })}
        <fieldset style={{marginTop:18}}>
          <legend>Παραστατικά που εξέδωσα προς πελάτη</legend>
          <div style={{display:'flex',gap:12,alignItems:'flex-end',flexWrap:'wrap'}}>
            <label>Δικό μου ΑΦΜ εκδότη
              <input inputMode="numeric" maxLength={14} value={issuer}
                onChange={event=>{setIssuer(event.target.value);setPage(0);}}
                style={{display:'block',padding:9}}/>
            </label>
            <label>Αναζήτηση ΑΦΜ πελάτη
              <input maxLength={34} value={inputVat}
                onChange={event=>{setInputVat(event.target.value);setSelection('');setPage(0);}}
                style={{display:'block',padding:9}}/>
            </label>
            <label>Πελάτης CITY
              <select value={selection} onChange={event=>{setSelection(event.target.value);setPage(0);}}
                style={{display:'block',padding:9,maxWidth:360}}>
                <option value="">Όλα τα παραστατικά</option>
                {options.map(({client,difference})=><option key={client.id} value={client.id}>
                  {client.name} · {client.vat_country}{client.vat_number}
                  {inputVat.trim() ? difference ? ' · Διαφορά '+difference+' ψηφίων' : ' · Ακριβής αντιστοιχία' : ''}
                </option>)}
                {manualVat&&<option value="vat">Απευθείας φίλτρο ΑΦΜ · {manualVat}</option>}
              </select>
            </label>
          </div>
          {inputVat.trim()&&!options.length&&<p>Δεν βρέθηκε πελάτης του CITY με αυτό ή κοντινό ΑΦΜ.</p>}
          {buyer&&!ownVat&&<p role="status">Συμπλήρωσε το δικό σου ΑΦΜ εκδότη για να φιλτραριστούν τα τιμολόγια του πελάτη.</p>}
          {selectedClient&&<p>Το φίλτρο χρησιμοποιεί το αποθηκευμένο ΑΦΜ του πελάτη {selectedClient.vat_country}{selectedClient.vat_number}.</p>}
        </fieldset>
        <p role="status">{rows.length} {filtering?'παραστατικά προς τον επιλεγμένο λήπτη':'παραστατικά περιόδου'}.
          {Object.values(data.sources).some(s=>s.skipped>0)&&' Η ΑΑΔΕ επέστρεψε και μη αναγνώσιμες ή διπλές εγγραφές.'}</p>
        <div className="scroll-x" style={{marginTop:12}}>
          <table>
            <thead><tr><th>Πηγή</th><th>Ημερομηνία</th><th>Παραστατικό</th><th>Εκδότης</th><th>Λήπτης</th>
              <th>Καθαρή</th><th>ΦΠΑ</th><th>Σύνολο</th><th>ΜΑΡΚ</th></tr></thead>
            <tbody>{rows.length ? rows.slice(page*rowsPerPage,(page+1)*rowsPerPage).map(item=><tr key={item.mark}>
              <td>{sourceLabels[item.source]}</td>
              <td>{item.issue_date}</td>
              <td>{item.invoice_type} · {[item.series,item.serial].filter(Boolean).join(' / ')||'—'}
                {['5.1','5.2'].includes(item.invoice_type)&&<small> · Πιστωτικό</small>}
                {item.cancelled_by_mark&&<small> · Ακυρωμένο</small>}
              </td>
              <td>{item.issuer_name&&<div>{item.issuer_name}</div>}{[item.issuer_country,item.issuer_vat].filter(Boolean).join(' ')}</td>
              <td>{item.counterpart_name&&<div>{item.counterpart_name}</div>}
                {[item.counterpart_country,item.counterpart_vat].filter(Boolean).join(' ')||'—'}</td>
              <td>{amount.format(Number(item.net))}</td><td>{amount.format(Number(item.vat))}</td>
              <td><b>{amount.format(Number(item.gross))}</b></td><td>{item.mark}</td>
            </tr>) : <tr><td colSpan={9}>{filtering
              ? 'Δεν βρέθηκαν παραστατικά από το δικό σου ΑΦΜ προς το επιλεγμένο ΑΦΜ λήπτη.'
              : 'Δεν εμφανίστηκαν παραστατικά για αυτό το διάστημα.'}</td></tr>}</tbody>
          </table>
        </div>
        {rows.length>rowsPerPage&&<div aria-label="Σελίδες αποτελεσμάτων" style={{display:'flex',gap:12,alignItems:'center',marginTop:12}}>
          <button type="button" className="button button-outline" disabled={page===0}
            onClick={()=>setPage(value=>value-1)}>Προηγούμενη</button>
          <span>{page+1} / {Math.ceil(rows.length/rowsPerPage)}</span>
          <button type="button" className="button button-outline" disabled={(page+1)*rowsPerPage>=rows.length}
            onClick={()=>setPage(value=>value+1)}>Επόμενη</button>
        </div>}
      </>}
    </div>
  </section>;
}

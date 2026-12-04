'use client';
import { useState } from 'react';

import type { MatchedInvoice } from '@/lib/mydata-client-matches';

type Preview = {
  invoices:MatchedInvoice[];
  filtered:number;
  skipped_invoice_elements:number;
  page_count:number;
  complete:boolean;
};
const rowsPerPage = 30;
function isoDay(offset:number) {
  const d=new Date();d.setUTCDate(d.getUTCDate()+offset);
  return d.toISOString().slice(0,10);
}
function formatCurrency(value:string) {
  return new Intl.NumberFormat('el-GR',{style:'currency',currency:'EUR'}).format(Number(value));
}

export function CityMydataInvoices() {
  const [from,setFrom]=useState(()=>isoDay(-30));
  const [to,setTo]=useState(()=>isoDay(0));
  const [issuer,setIssuer]=useState('');
  const [page,setPage]=useState(0);
  const [data,setData]=useState<Preview|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');

  async function check() {
    if (busy) return;
    setBusy(true);setError('');setData(null);setPage(0);
    try {
      const query=new URLSearchParams({from,to,issuer});
      const response=await fetch('/api/city/mydata/preview?'+query.toString(),
        {method:'GET',credentials:'same-origin',cache:'no-store'});
      const result=await response.json() as Preview & {error?:string;code?:string;aade_http_status?:number|null;aade_business_error_code?:string|null;aade_xml_root_element?:string|null};
      if (!response.ok) {
        const detail=[result.code||null,result.aade_http_status?('ΑΑΔΕ HTTP '+result.aade_http_status):null,result.aade_business_error_code?('Κωδικός σφάλματος ΑΑΔΕ '+result.aade_business_error_code):null,result.aade_xml_root_element?('XML root: '+result.aade_xml_root_element):null]
          .filter(Boolean).join(' · ');
        throw new Error((result.error||'Η ανάκτηση απέτυχε.')+(detail?' ('+detail+')':''));
      }
      setData(result);
    } catch (caught) {
      setError(caught instanceof Error?caught.message:'Σφάλμα ανάγνωσης');
    } finally {setBusy(false);}
  }
  const matched = data?.invoices.filter(invoice => invoice.client).length ?? 0;
  const total = data?.invoices.length ?? 0;
  return <>
    <section className="panel">
      <header><h2>ΑΑΔΕ myDATA · Αντιστοίχιση τιμολογίων</h2>
        <p>Προεπισκόπηση τιμολογίων και πιστωτικών ανά πελάτη.</p></header>
      <div className="panel-body">
        <div style={{display:'flex',gap:12,alignItems:'flex-end',flexWrap:'wrap'}}>
          <label>ΑΦΜ εκδότη
            <input inputMode="numeric" maxLength={9} value={issuer} disabled={busy}
              onChange={event=>{setIssuer(event.target.value);setData(null);setError('');}}
              style={{display:'block',padding:10}}/>
          </label>
          <label>Από
            <input type="date" value={from} disabled={busy} onChange={event=>{setFrom(event.target.value);setData(null);setError('');}}
              style={{display:'block',padding:10}}/>
          </label>
          <label>Έως
            <input type="date" value={to} disabled={busy} onChange={event=>{setTo(event.target.value);setData(null);setError('');}}
              style={{display:'block',padding:10}}/>
          </label>
          <button type="button" className="button button-green" disabled={busy||!from||!to||!/^\d{9}$/.test(issuer)||issuer==='000000000'}
            onClick={()=>void check()}>{busy?'Ανάκτηση…':'Προεπισκόπηση αντιστοίχισης'}</button>
        </div>
        {error&&<p role="alert">{error}</p>}
        {data&&<>
          {!data.complete&&<p role="status">Η ανάκτηση επέστρεψε μέρος των παραστατικών. Δοκίμασε μικρότερο διάστημα για πλήρη έλεγχο.</p>}
          <div className="metrics four" style={{marginTop:18}}>
            <div className="metric"><span className="eyebrow">ΠΑΡΑΣΤΑΤΙΚΑ</span><strong>{total}</strong></div>
            <div className="metric"><span className="eyebrow">ΜΕ ΠΕΛΑΤΗ CITY</span><strong>{matched}</strong></div>
            <div className="metric"><span className="eyebrow">ΧΩΡΙΣ ΑΝΤΙΣΤΟΙΧΙΣΗ</span><strong>{total-matched}</strong></div>
            <div className="metric"><span className="eyebrow">ΣΕΛΙΔΕΣ ΑΑΔΕ</span><strong>{data.page_count}</strong></div>
          </div>
          {(data.filtered>0||data.skipped_invoice_elements>0)&&<p>
            Εκτός φίλτρων {data.filtered} · Μη έγκυρα ή διπλά στην ίδια σελίδα {data.skipped_invoice_elements}
          </p>}
          <div className="scroll-x" style={{marginTop:18}}>
            <table>
              <thead><tr><th>Ημερομηνία</th><th>Παραστατικό</th><th>Λήπτης myDATA</th><th>ΑΦΜ λήπτη</th><th>Πελάτης CITY</th><th>Καθαρή</th><th>ΦΠΑ</th><th>Σύνολο</th><th>ΜΑΡΚ</th></tr></thead>
              <tbody>{total?data.invoices.slice(page*rowsPerPage,(page+1)*rowsPerPage).map(item=><tr key={item.mark}>
                <td>{item.issue_date}</td>
                <td>{item.invoice_type} · {[item.series,item.serial].filter(Boolean).join(' / ')||'—'}
                  {item.kind==='credit'&&<small> · Πιστωτικό</small>}
                  {item.cancelled_by_mark&&<small> · Ακυρωμένο</small>}
                </td>
                <td>{item.counterpart_name||'—'}</td>
                <td>{[item.counterpart_country,item.counterpart_vat].filter(Boolean).join(' ')||'—'}</td>
                <td>{item.client?.name??(item.counterpart_country&&item.counterpart_vat
                  ? 'Δεν βρέθηκε πελάτης' : 'Λείπει χώρα ή ΑΦΜ')}</td>
                <td>{formatCurrency(item.net)}</td><td>{formatCurrency(item.vat)}</td>
                <td><b>{formatCurrency(item.gross)}</b></td><td>{item.mark}</td>
              </tr>):<tr><td colSpan={9}>Δεν βρέθηκαν τιμολόγια ή πιστωτικά για τον εκδότη και το διάστημα που επέλεξες.</td></tr>}</tbody>
            </table>
          </div>
          {total>rowsPerPage&&<div aria-label="Σελίδες αποτελεσμάτων" style={{display:'flex',gap:12,alignItems:'center',marginTop:12}}>
            <button type="button" className="button button-outline" disabled={page===0}
              onClick={()=>setPage(value=>value-1)}>Προηγούμενη</button>
            <span>{page+1} / {Math.ceil(total/rowsPerPage)}</span>
            <button type="button" className="button button-outline" disabled={(page+1)*rowsPerPage>=total}
              onClick={()=>setPage(value=>value+1)}>Επόμενη</button>
          </div>}
        </>}
      </div>
    </section>
  </>;
}

'use client';
import { useState } from 'react';

type Invoice = {
  mark:string; uid:string|null; issuer_vat:string;
  counterpart_vat:string|null; counterpart_name:string|null;
  issue_date:string; invoice_type:string; series:string|null; serial:string|null;
  net:string; vat:string; gross:string; cancelled_by_mark:string|null;
};
type Preview = {
  source:string;mode:string;invoices:Invoice[];
  total_invoice_elements:number;skipped_invoice_elements:number;
  cancellations:number;has_more:boolean;
};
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
  const [data,setData]=useState<Preview|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');

  async function check() {
    if (busy) return;
    setBusy(true);setError('');setData(null);
    try {
      const query=new URLSearchParams({from,to});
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
  return <>
    <section className="panel">
      <header><h2>ΑΑΔΕ myDATA — Ανάγνωση τιμολογίων</h2>
        <p>Προεπισκόπηση παραστατικών που επιστρέφει το επίσημο API. Δεν γίνονται εγγραφές στην ΑΑΔΕ ή στη βάση του CITY.</p></header>
      <div className="panel-body">
        <p><b>Read-only σύνδεση.</b> Η πρώτη πραγματική ανάκτηση επιβεβαιώνει αν τα τιμολόγια του timologio είναι διαθέσιμα μέσω του συγκεκριμένου API user.</p>
        <div style={{display:'flex',gap:12,alignItems:'flex-end',flexWrap:'wrap'}}>
          <label>Από
            <input type="date" value={from} onChange={event=>setFrom(event.target.value)}
              style={{display:'block',padding:10}}/>
          </label>
          <label>Έως
            <input type="date" value={to} onChange={event=>setTo(event.target.value)}
              style={{display:'block',padding:10}}/>
          </label>
          <button type="button" className="button button-green" disabled={busy||!from||!to}
            onClick={()=>void check()}>{busy?'Ανάκτηση…':'Ανάγνωση από ΑΑΔΕ'}</button>
        </div>
        {error&&<p role="alert">{error}</p>}
        {data&&<>
          <div className="metrics four" style={{marginTop:18}}>
            <div className="metric"><span className="eyebrow">MYDATA RECORDS</span><strong>{data.total_invoice_elements}</strong><small>Παραστατικά σε αυτό το τμήμα</small></div>
            <div className="metric"><span className="eyebrow">CANCELLATIONS</span><strong>{data.cancellations}</strong><small>Ακυρώσεις</small></div>
            <div className="metric"><span className="eyebrow">SKIPPED</span><strong>{data.skipped_invoice_elements}</strong><small>Μη έγκυρα ή διπλά παραστατικά</small></div>
            <div className="metric"><span className="eyebrow">PAGES</span><strong>{data.has_more?'+' : '1'}</strong><small>{data.has_more?'Υπάρχουν και άλλα δεδομένα':'Πλήρες πρώτο τμήμα'}</small></div>
          </div>
          <div className="scroll-x" style={{marginTop:18}}>
            <table>
              <thead><tr><th>Ημερομηνία</th><th>Παραστατικό</th><th>Αντισυμβαλλόμενος</th><th>ΑΦΜ</th><th>Καθαρή</th><th>ΦΠΑ</th><th>Σύνολο</th><th>ΜΑΡΚ</th></tr></thead>
              <tbody>{data.invoices.length?data.invoices.map(item=><tr key={item.mark}>
                <td>{item.issue_date}</td>
                <td>{item.invoice_type} · {[item.series,item.serial].filter(Boolean).join(' / ')||'—'}</td>
                <td>{item.counterpart_name||'Δεν παρέχεται'}</td>
                <td>{item.counterpart_vat||'—'}</td>
                <td>{formatCurrency(item.net)}</td><td>{formatCurrency(item.vat)}</td>
                <td><b>{formatCurrency(item.gross)}</b></td>
                <td>{item.mark}{item.cancelled_by_mark&&<small> · Ακυρωμένο</small>}</td>
              </tr>):<tr><td colSpan={8}>{data.total_invoice_elements > 0
                ? 'Η ΑΑΔΕ επέστρεψε εγγραφές, αλλά καμία δεν μπορούσε να εμφανιστεί.'
                : data.has_more ? 'Δεν υπάρχουν παραστατικά στο πρώτο τμήμα.'
                : 'Δεν επιστράφηκαν παραστατικά για αυτό το διάστημα.'}</td></tr>}</tbody>
            </table>
          </div>
          {data.has_more&&<p>Η προεπισκόπηση δείχνει μόνο το πρώτο τμήμα. Ο τελικός συγχρονισμός θα υποστηρίζει σελιδοποίηση και αποφυγή διπλοεγγραφών.</p>}
        </>}
      </div>
    </section>
  </>;
}

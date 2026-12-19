import { summarizeClientReceivables, type BillingClient, type PeriodInvoice } from '@/lib/mydata-client-matches';
import { exportMydataReceivables, receivableAgeLabels } from '@/lib/mydata-receivables-csv';
import type { InvoiceReceipts } from '@/lib/city-receipt-amounts';

const greekDate = (date:string) => date.split('-').reverse().join('/');

export function CityMydataReceivables({invoices,issuer,asOf,clientsByVat,receipts,clientIds,partial,from,to,formatCents,onOpenClient}:{
  invoices:PeriodInvoice[];
  issuer:string;
  asOf:string;
  clientsByVat:ReadonlyMap<string,BillingClient>;
  receipts:Record<string,InvoiceReceipts>;
  clientIds:Set<string>|null;
  partial:boolean;
  from:string;
  to:string;
  formatCents:(cents:bigint)=>string;
  onOpenClient:(client:BillingClient)=>void;
}) {
  const summary = summarizeClientReceivables(invoices,issuer,asOf,clientsByVat,receipts);
  const clients = clientIds ? summary.clients.filter(row=>clientIds.has(row.client.id)) : summary.clients;
  const total = clients.reduce((sum,row)=>sum+row.balance,BigInt(0));
  const openCount = clients.reduce((sum,row)=>sum+row.openInvoices,0);
  const review = clients.reduce((sum,row)=>sum+row.review,0);
  const unmatched = clientIds ? 0 : summary.unmatched;

  function downloadCsv() {
    const csv=exportMydataReceivables(clients,{from,to,asOf,partial,unmatched});
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
    const link=document.createElement('a');
    link.href=url;
    link.download='city-receivables-'+from+'_'+to+'.csv';
    link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  return <section aria-label="Εκκρεμείς εισπράξεις">
    <p><small>Τιμολόγια έκδοσης {greekDate(from)} – {greekDate(to)} · Υπόλοιπα στις {greekDate(asOf)}</small></p>
    {partial&&<p role="status">Η ανάκτηση από το myDATA έμεινε ημιτελής. Η εικόνα της περιόδου είναι μερική.</p>}
    {unmatched>0&&<p role="status">{unmatched} τιμολόγια χωρίς αντιστοίχιση σε πελάτη CITY.</p>}
    {clients.length>0&&<>
      <button type="button" className="button button-outline" onClick={downloadCsv}>Εξαγωγή CSV</button>
      {openCount>0&&<div className="metrics" style={{marginTop:12,gridTemplateColumns:'repeat(auto-fit,minmax(min(150px,100%),1fr))'}}>
        {receivableAgeLabels.map((label,index)=><div className="metric" key={label}>
          <span className="eyebrow">{label} από έκδοση</span>
          <strong>{formatCents(clients.reduce((sum,row)=>sum+row.aging[index],BigInt(0)))}</strong>
        </div>)}
      </div>}
      <p>
        {openCount>0&&<><strong>Υπολογισμένο υπόλοιπο {formatCents(total)}</strong>{' · '+openCount+' ανοιχτά τιμολόγια'}</>}
        {openCount>0&&review>0&&' · '}
        {review>0&&review+' τιμολόγια για έλεγχο'}
      </p>
      <div className="scroll-x">
        <table>
          <thead><tr><th scope="col">Πελάτης</th><th scope="col">Υπόλοιπο</th>
            <th scope="col">Ανοιχτά τιμολόγια</th><th scope="col">Παλαιότερο ανοιχτό</th>
            <th scope="col">Για έλεγχο</th></tr></thead>
          <tbody>{clients.map(row=><tr key={row.client.id}>
            <th scope="row" data-label="Πελάτης"><button type="button" className="button button-outline" onClick={()=>onOpenClient(row.client)}>
              {row.client.name}
            </button><small style={{display:'block'}}>{row.client.vat_country}{row.client.vat_number}</small></th>
            <td data-label="Υπόλοιπο"><strong>{row.openInvoices ? formatCents(row.balance) : '—'}</strong></td>
            <td data-label="Ανοιχτά τιμολόγια">{row.openInvoices || '—'}</td>
            <td data-label="Παλαιότερο ανοιχτό">{row.oldest ? greekDate(row.oldest) : '—'}</td>
            <td data-label="Για έλεγχο">{row.review || '—'}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </>}
    {!clients.length&&!partial&&<p role="status">{unmatched
      ? 'Δεν υπάρχουν εκκρεμότητες για τους αντιστοιχισμένους πελάτες της περιόδου.'
      : 'Δεν βρέθηκαν εκκρεμείς εισπράξεις για την προβολή σου.'}</p>}
  </section>;
}

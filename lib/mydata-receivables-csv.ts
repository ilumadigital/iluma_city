import { cityDate } from './city-dates.ts';
import type { summarizeClientReceivables } from './mydata-client-matches.ts';

export const receivableAgeLabels = ['0–30 ημέρες','31–60 ημέρες','61–90 ημέρες','91+ ημέρες'];

type ReceivablesRows = ReturnType<typeof summarizeClientReceivables>['clients'];

function field(value:string) {
  // Spreadsheet applications can evaluate a customer name as a formula.
  const safe = /^\s*[=+\-@]/.test(value) || /^[\t\r\n]/.test(value) ? "'"+value : value;
  return '"'+safe.replaceAll('"','""')+'"';
}

function euros(cents:bigint) {
  return String(cents/BigInt(100))+','+String(cents%BigInt(100)).padStart(2,'0');
}

export function exportMydataReceivables(rows:ReceivablesRows,scope:{from:string;to:string;asOf:string;partial:boolean;unmatched:number}) {
  const {from,to,asOf,partial,unmatched} = scope;
  const header = ['Πελάτης','ΑΦΜ','Υπόλοιπο (€)','Ανοιχτά τιμολόγια','Παλαιότερο ανοιχτό','Για έλεγχο',
    ...receivableAgeLabels,'Έκδοση από','Έκδοση έως','Υπόλοιπα στις','Μερική ανάκτηση','Χωρίς αντιστοίχιση στην προβολή'];
  const records = rows.map(row=>[
    row.client.name,row.client.vat_country+row.client.vat_number,row.openInvoices ? euros(row.balance) : '',
    String(row.openInvoices),row.oldest ? cityDate(row.oldest) : '',String(row.review),
    ...row.aging.map(amount=>row.openInvoices ? euros(amount) : ''),
    cityDate(from),cityDate(to),cityDate(asOf),partial?'Ναι':'Όχι',String(unmatched)
  ]);
  return '\uFEFF'+[header,...records].map(row=>row.map(field).join(';')).join('\r\n')+'\r\n';
}

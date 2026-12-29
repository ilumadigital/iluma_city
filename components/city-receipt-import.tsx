'use client';
import { cityDate } from '@/lib/city-dates';

import { useState } from 'react';
import { parseReceiptCsv, parseReceiptSheet, type ReceiptImportRow, type ReceiptImportResult } from '@/lib/city-receipt-import';
import type { InvoiceReceipts } from '@/lib/city-receipt-amounts';

type ImportRequestRow=ReceiptImportRow&{token:string};
const labels={ready:'Έτοιμη',already:'Ήδη καταχωρισμένη',review:'Για έλεγχο'};
const template='data:text/csv;charset=utf-8,'+encodeURIComponent('\uFEFFΜΑΡΚ;Ποσό;Ημερομηνία είσπραξης;Αναφορά\r\n');

export function CityReceiptImport({receipts,buyers,onImported}:{
  receipts:Record<string,InvoiceReceipts>;buyers:Map<string,string>;onImported:(count:number)=>void;
}) {
  const [rows,setRows]=useState<ImportRequestRow[]>([]);
  const [results,setResults]=useState<ReceiptImportResult[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const readyLines=new Set(results.filter(result=>result.status==='ready').map(result=>result.line));
  const rowByLine=new Map(rows.map(row=>[row.line,row]));

  async function send(action:'preview'|'apply',input:ImportRequestRow[]) {
    const response=await fetch('/api/city/mydata/receipts/import',{
      method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action,rows:input})
    });
    const reply=await response.json() as {results?:ReceiptImportResult[];imported?:number;error?:string};
    if (!response.ok||!reply.results) throw new Error(reply.error||'Η εισαγωγή δεν ολοκληρώθηκε.');
    return {results:reply.results,imported:reply.imported??0};
  }

  async function read(file:File) {
    setBusy(true);setError('');setNotice('');setRows([]);setResults([]);
    try {
      if (file.size>2*1024*1024) throw new Error('Επίλεξε αρχείο έως 2 MB.');
      const name=file.name.toLowerCase();
      let sheet:unknown[][];
      if (name.endsWith('.csv')) sheet=parseReceiptCsv(await file.text());
      else if (name.endsWith('.xlsx')) sheet=await (await import('read-excel-file/browser')).readSheet(file);
      else throw new Error('Επίλεξε αρχείο Excel (.xlsx) ή CSV.');
      const {rows:parsed,rejected}=parseReceiptSheet(sheet);
      const input=parsed.map(row=>({...row,token:receipts[row.mark]?.token??''}));
      const preview=input.length ? await send('preview',input) : {results:[]};
      setRows(input);
      setResults([...preview.results,...rejected].sort((a,b)=>a.line-b.line));
    } catch (caught) {
      setError(caught instanceof Error?caught.message:'Το αρχείο δεν διαβάστηκε.');
    } finally {setBusy(false);}
  }

  async function apply() {
    if (busy||!readyLines.size) return;
    setBusy(true);setError('');setNotice('');
    try {
      const reply=await send('apply',rows.filter(row=>readyLines.has(row.line)));
      const changed=new Map(reply.results.map(result=>[result.line,result]));
      setResults(current=>current.map(row=>{
        const result=changed.get(row.line);
        return result?.status==='ready' ? {...result,status:'already',message:'Εισήχθη.'} : result??row;
      }));
      if (reply.imported) onImported(reply.imported);
      else setNotice('Οι επιλεγμένες γραμμές είχαν ήδη περαστεί.');
    } catch (caught) {
      setError(caught instanceof Error?caught.message:'Η εισαγωγή δεν ολοκληρώθηκε.');
    } finally {setBusy(false);}
  }

  return <details style={{margin:'12px 0'}}>
    <summary>Εισαγωγή εισπράξεων από Excel</summary>
    <p>Διάλεξε την περίοδο έκδοσης των αντίστοιχων τιμολογίων. Το αρχείο περιέχει ΜΑΡΚ, ποσό και ημερομηνία είσπραξης (dd/mm/yyyy).
      Η προαιρετική αναφορά διακρίνει επαναλαμβανόμενες εισπράξεις.</p>
    <div style={{display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}}>
      <a className="button button-outline" href={template} download="eisprakseis-city.csv">Λήψη προτύπου CSV</a>
      <label>Αρχείο εισπράξεων <input type="file" accept=".xlsx,.csv" disabled={busy}
        onChange={event=>{
          const file=event.target.files?.[0];
          event.target.value='';
          if (file) void read(file);
        }}/></label>
    </div>
    {busy&&<p role="status">Επεξεργασία εισπράξεων…</p>}
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {results.length>0&&<>
      <div className="scroll-x" style={{margin:'12px 0'}}>
        <table>
          <thead><tr><th>Γραμμή</th><th>ΜΑΡΚ</th><th>Πελάτης CITY</th><th>Ποσό</th><th>Ημερομηνία</th><th>Κατάσταση</th></tr></thead>
          <tbody>{results.map(result=>{
            const row=rowByLine.get(result.line);
            return <tr key={result.line}>
              <td data-label="Γραμμή">{result.line}</td><td data-label="ΜΑΡΚ">{row?.mark??'—'}</td><td data-label="Πελάτης CITY">{(row&&buyers.get(row.mark))??'—'}</td>
              <td data-label="Ποσό">{row?.amount??'—'}</td><td data-label="Ημερομηνία">{row ? cityDate(row.receivedOn) : '—'}</td>
              <td data-label="Κατάσταση"><b>{labels[result.status]}</b> · {result.message}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <button type="button" className="button button-green" disabled={busy||!readyLines.size} onClick={()=>void apply()}>
        Εισαγωγή έτοιμων γραμμών ({readyLines.size})
      </button>
    </>}
  </details>;
}

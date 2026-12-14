import {parseReceiptCsv} from './city-receipt-import.ts';
export function leadRows(text:string){
 const rows=parseReceiptCsv(text).filter(r=>r.some(v=>v.trim()));
 const fields=rows.shift()?.map(v=>v.trim().toLowerCase()).join(';');
 if(!['company_name;city;phone;source','επιχείρηση;πόλη;τηλέφωνο;πηγή'].includes(fields||'')||!rows.length||rows.length>100)
 throw Error('Χρειάζονται οι 4 στήλες του υποδείγματος και 1 έως 100 εγγραφές.');
 return rows.map((row,i)=>{
  const [name,city,phone,source]=row.map(v=>v.trim());
  if(row.length!==4||!name||row.some((v,j)=>v.includes('\0')||v.length>[200,120,60,120][j]))throw Error('Έλεγξε τη γραμμή '+(i+2));
  return {name,city,phone,source};
 });
}

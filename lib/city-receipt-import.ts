import { isReceiptDate, receiptCents } from './city-receipt-amounts.ts';

export const MAX_RECEIPT_IMPORT_ROWS=100;
export type ReceiptImportRow={line:number;mark:string;amount:string;receivedOn:string;reference:string};
export type ReceiptImportResult={line:number;status:'ready'|'already'|'review';message:string};

const aliases={
  mark:['μαρκ','mark','invoice mark'],
  amount:['ποσο','amount','ποσο εισπραξης'],
  receivedOn:['ημερομηνια εισπραξης','ημερομηνια','date','received on'],
  reference:['αναφορα','reference','κωδικος εισπραξης']
};
const normalize=(value:unknown)=>String(value??'').normalize('NFD').toLowerCase()
  .replace(/\p{M}/gu,'').replace(/ς/g,'σ').replace(/[.]/g,'').trim().replace(/\s+/g,' ');
const date=(value:unknown)=>{
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString().slice(0,10);
  const raw=String(value??'').trim();
  const parts=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  return parts ? parts[3]+'-'+parts[2].padStart(2,'0')+'-'+parts[1].padStart(2,'0') : raw;
};

export function parseReceiptSheet(sheet:unknown[][]) {
  const populated=sheet.map((cells,index)=>({cells,line:index+1}))
    .filter(row=>row.cells.some(cell=>String(cell??'').trim()));
  const header=populated[0]?.cells.map(normalize)??[];
  const column=(key:keyof typeof aliases)=>header.findIndex(name=>aliases[key].map(normalize).includes(name));
  const mark=column('mark'),amount=column('amount'),receivedOn=column('receivedOn'),reference=column('reference');
  if ([mark,amount,receivedOn].some(index=>index<0))
    throw new Error('Χρειάζονται στήλες ΜΑΡΚ, Ποσό και Ημερομηνία είσπραξης.');
  if (populated.length<=1) throw new Error('Το αρχείο δεν περιέχει εισπράξεις.');
  if (populated.length>MAX_RECEIPT_IMPORT_ROWS+1)
    throw new Error('Επίλεξε αρχείο με έως '+MAX_RECEIPT_IMPORT_ROWS+' εισπράξεις.');
  const rows:ReceiptImportRow[]=[];
  const rejected:ReceiptImportResult[]=[];
  for (const {cells,line} of populated.slice(1)) {
    const rawMark=cells[mark];
    const invoiceMark=typeof rawMark==='number' && (!Number.isSafeInteger(rawMark)||rawMark>=1e15)
      ? '' : String(rawMark??'').trim();
    const value=String(cells[amount]??'').trim().replace(/\s*€$/,'');
    const paymentDate=date(cells[receivedOn]);
    const ref=String(cells[reference]??'').normalize('NFC').trim();
    if (!/^[1-9]\d{0,19}$/.test(invoiceMark)||!receiptCents(value)||!isReceiptDate(paymentDate)||ref.length>100) {
      rejected.push({line,status:'review',message:'Έλεγξε ΜΑΡΚ, ποσό, ημερομηνία ή μήκος αναφοράς.'});
    } else rows.push({line,mark:invoiceMark,amount:value,receivedOn:paymentDate,reference:ref});
  }
  return {rows,rejected};
}

export function parseReceiptCsv(source:string) {
  // Semicolon-delimited UTF-8, as used by the download template.
  const text=source.replace(/^\uFEFF/,'');
  const rows:string[][]=[];
  let row:string[]=[];let field='';let quoted=false;
  for (let index=0;index<text.length;index++) {
    const char=text[index];
    if (char==='"') {
      if (quoted&&text[index+1]==='"') {field+='"';index++;}
      else if (quoted||!field) quoted=!quoted;
      else throw new Error('Το CSV περιέχει μη έγκυρα εισαγωγικά.');
    } else if (!quoted&&(char===';'||char==='\n'||char==='\r')) {
      row.push(field);field='';
      if (char!==';') {
        rows.push(row);row=[];
        if (char==='\r'&&text[index+1]==='\n') index++;
      }
    } else field+=char;
  }
  if (quoted) throw new Error('Το CSV περιέχει μη κλεισμένα εισαγωγικά.');
  rows.push([...row,field]);
  return rows;
}

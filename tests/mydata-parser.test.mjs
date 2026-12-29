import assert from 'node:assert/strict';
import { parseMydataXml } from '../lib/mydata-parser.ts';
// Synthetic fixture only; no real tax IDs, credentials or AADE calls.
const sample = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<req:RequestedDoc xmlns:req=\"https://www.aade.gr/myDATA/invoices/v1.0\" xmlns:inv=\"https://www.aade.gr/myDATA/invoices/v1.0\">\n <req:invoicesDoc>\n  <inv:invoice>\n   <inv:uid>fixture1</inv:uid><inv:mark>123456789012345</inv:mark>\n   <inv:issuer><inv:vatNumber>123456789</inv:vatNumber><inv:country>GR</inv:country></inv:issuer>\n   <inv:counterpart><inv:vatNumber>987654321</inv:vatNumber><inv:country>GR</inv:country><inv:name>Sample Co</inv:name></inv:counterpart>\n   <inv:invoiceHeader><inv:series>A</inv:series><inv:aa>17</inv:aa><inv:issueDate>2026-11-28</inv:issueDate><inv:invoiceType>2.1</inv:invoiceType></inv:invoiceHeader>\n   <inv:invoiceSummary><inv:totalNetValue>100.00</inv:totalNetValue><inv:totalVatAmount>24.00</inv:totalVatAmount><inv:totalGrossValue>124.00</inv:totalGrossValue></inv:invoiceSummary>\n  </inv:invoice>\n </req:invoicesDoc>\n <req:cancelledInvoicesDoc><req:cancelledInvoice><req:invoiceMark>1</req:invoiceMark><req:cancellationMark>2</req:cancellationMark></req:cancelledInvoice></req:cancelledInvoicesDoc>\n <req:continuationToken><req:nextPartitionKey>p1</req:nextPartitionKey><req:nextRowKey>r1</req:nextRowKey></req:continuationToken>\n</req:RequestedDoc>";
const parsed=parseMydataXml(sample);
assert.equal(parsed.total_invoice_elements,1);
assert.equal(parsed.skipped_invoice_elements,0);
assert.deepEqual(parsed.invoices.map(x=>[x.mark,x.counterpart_name,x.gross]),[['123456789012345','Sample Co','124.00']]);
assert.deepEqual(parsed.continuation,{nextPartitionKey:'p1',nextRowKey:'r1'});
assert.throws(()=>parseMydataXml(sample.replace('<req:cancellationMark>2','<req:cancellationMark>bad')),/INVALID_MYDATA_CANCELLATION/);
assert.deepEqual(parsed.cancellations,[{invoice_mark:'1',cancellation_mark:'2'}]);
assert.throws(()=>parseMydataXml('<!DOCTYPE x><RequestedDoc/>'),/UNSAFE_XML_RESPONSE/);
assert.throws(()=>parseMydataXml('<RequestedDoc>'),/INVALID_MYDATA_XML/);
assert.throws(()=>parseMydataXml('<unexpected/>'),/UNEXPECTED_MYDATA_SCHEMA/);
assert.equal(parseMydataXml('<RequestedDoc/>').total_invoice_elements,0);
assert.throws(() => parseMydataXml('<RequestedDoc>Upstream error</RequestedDoc>'), /UNEXPECTED_MYDATA_SCHEMA/);
assert.throws(() => parseMydataXml('<RequestedDoc><invoicesDoc>Upstream error</invoicesDoc></RequestedDoc>'), /UNEXPECTED_MYDATA_SCHEMA/);
assert.throws(() => parseMydataXml('<RequestedDoc><continuationToken><nextRowKey>r1</nextRowKey></continuationToken></RequestedDoc>'), /INVALID_MYDATA_PAGINATION/);
const invoice = sample.match(/<inv:invoice>[\s\S]*?<\/inv:invoice>/)[0];
const duplicate = invoice.replace('123456789012345', '000123456789012345');
const invalidDate = invoice.replace('2026-11-28', '2026-11-31').replace('123456789012345', '8888888');
const invalidMark = invoice.replace('123456789012345', '0');
const repeated = parseMydataXml(sample.replace('</req:invoicesDoc>', duplicate + invalidDate + invalidMark + '</req:invoicesDoc>'));
assert.equal(repeated.total_invoice_elements, 4);
assert.equal(repeated.skipped_invoice_elements, 3);
assert.equal(repeated.identical_invoice_elements,1);
assert.equal(repeated.unreadable_invoice_elements,2);
assert.equal(repeated.conflicting_invoice_elements,0);
const conflicting=parseMydataXml(sample.replace('</req:invoicesDoc>',duplicate.replace('124.00','125.00')+'</req:invoicesDoc>'));
assert.equal(conflicting.conflicting_invoice_elements,1);
assert.equal(conflicting.identical_invoice_elements,0);
assert.deepEqual(repeated.invoices, parsed.invoices);
console.log('PASS: Namespaced myDATA XML parsing, cancellation, paging and unsafe XML denials');

const {collectMydataPages,matchMydataInvoices} = await import('../lib/mydata-client-matches.ts');
const original = parsed.invoices[0];
assert.equal(original.counterpart_country, 'GR');
const foreign = parseMydataXml(sample.replace('987654321','CY12345678X').replace(
  '<inv:country>GR</inv:country><inv:name>', '<inv:country>CY</inv:country><inv:name>'
)).invoices[0];
assert.equal(foreign.counterpart_vat,'12345678X');
assert.equal(foreign.counterpart_country,'CY');
const batch = await collectMydataPages(parsed,async token => {
  assert.deepEqual(token,parsed.continuation);
  return {...parsed,continuation:null,invoices:[
    original,{...foreign,mark:'2',invoice_type:'5.1'},
    {...original,mark:'3',issuer_vat:'999999999'},
    {...original,mark:'4',invoice_type:'14.5'},
    {...original,mark:'5',counterpart_country:null},
    {...original,mark:'6',issue_date:'2026-10-28'},
  ],cancellations:[{invoice_mark:original.mark,cancellation_mark:'99'}]};
},Date.now()+1000);
assert.equal(batch.complete,true);
assert.equal(batch.pageCount,2);
assert.equal(batch.invoices.length,6);
const clients = [
  {id:'a',name:'Greek client',vat_country:'GR',vat_number:'987654321'},
  {id:'b',name:'Cypriot client',vat_country:'CY',vat_number:'12345678X'},
  {id:'c',name:'Different country',vat_country:'CY',vat_number:'987654321'}
];
const matches = matchMydataInvoices(batch,'123456789','2026-11-01','2026-11-30',clients);
assert.equal(matches.filtered,3);
assert.deepEqual(matches.rows.map(row=>[row.client?.id,row.kind,row.cancelled_by_mark]),
  [['b','credit',null],[undefined,'invoice',null],['a','invoice','99']]);
const repeatedPage = await collectMydataPages(parsed,async () => parsed,Date.now()+1000);
assert.equal(repeatedPage.complete,false);
assert.equal(repeatedPage.stop,'cursor_repeat');
const limited=await collectMydataPages(parsed,async()=>assert.fail(),Date.now()+1000,{pageLimit:1,keepPartial:true});
assert.equal(limited.stop,'page_limit');
const timed=await collectMydataPages(parsed,async()=>assert.fail(),Date.now()-1);
assert.equal(timed.stop,'deadline');
assert.equal(repeatedPage.pageCount,2);
assert.equal(repeatedPage.invoices.length,1);
console.log('PASS: invoice/client matching, country, issuer, type, date, multi-page cancellation and duplicates');

const {mergeMydataPeriod,selectIssuedInvoices,customerVatOptions} = await import('../lib/mydata-client-matches.ts');
const incoming = {...original,mark:'8',issuer_country:'GR',issuer_vat:original.counterpart_vat,
  counterpart_country:'GR',counterpart_vat:original.issuer_vat};
const buyer = {vat_country:'GR',vat_number:original.counterpart_vat};
const all = mergeMydataPeriod({
  transmitted:{...batch,invoices:[original,incoming,{...original,mark:'9',invoice_type:'11.1'}]},
  received:{...batch,invoices:[incoming,{...original,mark:'10'},original],
    cancellations:new Map([[original.mark,'100']])}
},'2026-01-01','2026-12-31');
assert.equal(all.length,4);
assert.equal(all.find(row=>row.mark==='10').source,'received');
assert.equal(all.find(row=>row.mark===original.mark).cancelled_by_mark,'100');
assert.deepEqual(selectIssuedInvoices(all,original.issuer_vat,buyer).map(row=>row.mark),['9','10',original.mark]);
assert.equal(selectIssuedInvoices(all,original.issuer_vat,{...buyer,vat_country:'CY'}).length,0);
assert.deepEqual(customerVatOptions(clients,'EL 987654321').map(option=>[option.client.id,option.difference]),[['a',0]]);
assert.deepEqual(customerVatOptions(clients,'987654399').map(option=>[option.client.id,option.difference]),[['a',2]]);
assert.deepEqual(customerVatOptions(clients,'9876543').map(option=>[option.client.id,option.difference]),[['a',2]]);
assert.equal(customerVatOptions(clients,'987654999').length,0);
assert.equal(customerVatOptions(clients,'CY12345678X')[0].client.id,'b');
assert.equal(customerVatOptions([{...clients[0],name:'Ιωάννης Πελάτης'}],'ιωαννης πελατησ')[0].client.id,'a');

const foreignIssuer = parseMydataXml(sample.replace(
  '<inv:vatNumber>123456789</inv:vatNumber><inv:country>GR</inv:country>',
  '<inv:vatNumber>CY12345678X</inv:vatNumber><inv:country>CY</inv:country>'
)).invoices[0];
assert.equal(foreignIssuer.issuer_country,'CY');
assert.equal(foreignIssuer.issuer_vat,'12345678X');
console.log('PASS: both myDATA feeds, exact outgoing filtering, foreign issuers and approximate customer search');

const {summarizeBilledInvoices,isIssuedBy,billingVatKey} = await import('../lib/mydata-client-matches.ts');
const sampleCharges = [
  ['125.00','30.00','155.00'],['5300.00','1272.00','6572.00'],['600.00','144.00','744.00'],
  ['500.00','120.00','620.00'],['400.00','96.00','496.00'],
].map(([net,vat,gross],index)=>({...original,mark:String(index+500),source:'transmitted',net,vat,gross}));
assert.deepEqual(summarizeBilledInvoices(sampleCharges),
  {count:5,net:692500n,vat:166200n,gross:858700n});
assert.deepEqual(summarizeBilledInvoices([...sampleCharges,
  {...sampleCharges[0],invoice_type:'5.1',net:'-25.10',vat:'6.02',gross:'31.12'},
  {...sampleCharges[1],cancelled_by_mark:'999'},
  {...sampleCharges[2],invoice_type:'9.3'},
]),{count:6,net:689990n,vat:165598n,gross:855588n});
assert.equal(isIssuedBy(incoming,original.issuer_vat),false);
assert.notEqual(billingVatKey('GR',original.counterpart_vat),billingVatKey('CY',original.counterpart_vat));
console.log('PASS: reconciled five-invoice totals, signed credits, excluded cancellations and non-invoice records');

const {receiptCents,receivedCents} = await import('../lib/city-receipt-amounts.ts');
assert.equal(receiptCents('35,01'),3501n);
assert.equal(receiptCents('9999999999999.99'),999999999999999n);
assert.equal(receiptCents('10,999'),null);
assert.equal(receiptCents('-4.00'),null);
assert.equal(receivedCents([
  {id:'first',cents:'3501',received_on:'2026-12-01',voided:false},
  {id:'voided',cents:'100',received_on:'2026-12-02',voided:true},
  {id:'second',cents:'99',received_on:'2026-12-03',voided:false},
]),3600n);
console.log('PASS: receipt precision, invalid amounts and cancelled receipt exclusion');

const {allocateReceipt} = await import('../lib/city-receipt-amounts.ts');
const balances=[{mark:'1',balance:5000n},{mark:'2',balance:4000n},{mark:'3',balance:3000n}];
assert.deepEqual(allocateReceipt(6500n,balances).allocations.map(x=>[x.invoice.mark,x.cents]),
  [['1',5000n],['2',1500n]]);
assert.equal(allocateReceipt(13000n,balances).remainder,1000n);
assert.deepEqual(allocateReceipt(100n,[{balance:0n},...balances]).allocations.map(x=>x.cents),[100n]);

const {parseReceiptCsv,parseReceiptSheet} = await import('../lib/city-receipt-import.ts');
const csv=parseReceiptCsv('\uFEFFΜΑΡΚ;Ποσό;Ημερομηνία είσπραξης;Αναφορά\r\n1234567;30,25;7/12/2026;"Πληρωμή;1"');
assert.deepEqual(parseReceiptSheet(csv).rows,[{
  line:2,mark:'1234567',amount:'30,25',receivedOn:'2026-12-07',reference:'Πληρωμή;1'
}]);
const sheet=parseReceiptSheet([['mark','amount','date'],[1234567,20.25,new Date('2026-12-01T00:00:00Z')],
  [1000000000000000,40,'2026-12-01'],['1234568',40,'31/11/2026']]);
assert.equal(sheet.rows[0].receivedOn,'2026-12-01');
assert.deepEqual(sheet.rejected.map(row=>row.line),[3,4]);
assert.throws(()=>parseReceiptSheet([['name','amount']]),/ΜΑΡΚ/);
console.log('PASS: receipt import CSV and Excel columns, date validation, decimal amounts and long MARK checks');

const {relateMydataCredits}=await import('../lib/mydata-client-matches.ts');
const creditXml=invoice.replace('<inv:invoiceType>2.1</inv:invoiceType>',
  '<inv:invoiceType>5.1</inv:invoiceType><inv:correlatedInvoices>000123456789012345</inv:correlatedInvoices>'+
  '<inv:correlatedInvoices>123456789012345</inv:correlatedInvoices>');
const decodedCredit=parseMydataXml(sample.replace(invoice,creditXml)).invoices[0];
assert.deepEqual(decodedCredit.related_marks,[original.mark]);
assert.equal(decodedCredit.invalid_related_marks,false);
const badCredit=parseMydataXml(sample.replace(invoice,creditXml.replace(
  '<inv:correlatedInvoices>123456789012345</inv:correlatedInvoices>',
  '<inv:correlatedInvoices>bad</inv:correlatedInvoices>'))).invoices[0];
assert.equal(badCredit.invalid_related_marks,true);
const charged={...original,source:'transmitted'};
const linked={...decodedCredit,mark:'87654',source:'transmitted'};
const relations=relateMydataCredits([
  charged,linked,
  {...linked,mark:'87655',invoice_type:'5.2'},
  {...linked,mark:'87656',counterpart_vat:'012345678'},
  {...linked,mark:'87657',related_marks:[original.mark,'99']},
  {...linked,mark:'87658',cancelled_by_mark:'99'},
  {...linked,mark:'87659',invalid_related_marks:true},
  {...linked,mark:'87660',related_marks:['99']},
  {...linked,mark:'87661',issuer_vat:'111111111'},
],original.issuer_vat);
assert.equal(relations.credits.get('87654').status,'linked');
for (const mark of ['87655','87656','87657','87659','87660'])
  assert.equal(relations.credits.get(mark).status,'review');
assert.equal(relations.credits.get('87658').status,'cancelled');
assert.equal(relations.credits.has('87661'),false);
assert.deepEqual(relations.creditsByInvoice.get(original.mark).map(row=>row.mark),['87654']);
console.log('PASS: correlated MARK decoding and credit eligibility by issuer, buyer, status and reference count');

const {buildClientStatement,statementAmount,statementPageSize}=await import('../lib/city-client-statement.ts');
const olderInvoices=Array.from({length:20},(_,i)=>({
  ...charged,mark:String(i+100),issue_date:'2022-01-03',net:'1',vat:'0',gross:'1'
}));
const statementInput={
  invoices:[...olderInvoices,charged,{...linked,issue_date:'2026-12-05',net:'-20',vat:'-4',gross:'-24'}],
  asOf:'2026-12-07',issuerVat:charged.issuer_vat,complete:true,notice:null,
  receipts:[
    {invoice_mark:charged.mark,id:'first',cents:'4000',received_on:'2026-12-01',voided:false},
    {invoice_mark:charged.mark,id:'voided',cents:'5000',received_on:'2026-12-02',voided:true},
    {invoice_mark:charged.mark,id:'future',cents:'100',received_on:'2026-12-08',voided:false},
    {invoice_mark:'8',id:'unlinked',cents:'1000',received_on:'2022-01-04',voided:false}
  ]
};
const statement=buildClientStatement(statementInput);
assert.equal(statement.documents.length,22);
assert.equal(statement.documents[0].mark,linked.mark);
assert.equal(statement.documents[1].remaining,6000n);
assert.equal(statement.documents[1].paid,4000n);
assert.equal(statement.documents.slice(0,statementPageSize).length,20);
assert.equal(statement.documents.slice(statementPageSize).length,2);
assert.equal(statement.documents.at(-1).date,'2022-01-03');
assert.equal(statement.billed,12000n);
assert.equal(statement.received,5000n);
assert.equal(statement.outstanding,8000n);
assert.equal(statement.review,1);
assert.equal(statement.movements.find(row=>row.id==='future').future,true);
assert.equal(statementAmount('-24.01'),-2401n);
const partialStatement=buildClientStatement({...statementInput,complete:false});
assert.equal(partialStatement.outstanding,null);
assert.equal(partialStatement.billed,null);
assert.equal(partialStatement.received,5000n);
assert.equal(repeated.unreadable_invoice_elements,2);
console.log('PASS: all-history customer statement, 20-row window, credits, unmatched receipts, voids, future entries and partial totals');

const {calculateMydataCollectibles}=await import('../lib/mydata-client-matches.ts');
const laterCredit={...linked,issue_date:'2026-12-05',gross:'-30.01'};
const anotherCredit={...laterCredit,mark:'87662',gross:'20.00'};
const collectible=(...rows)=>calculateMydataCollectibles([charged,...rows],original.issuer_vat).get(charged.mark);
assert.deepEqual(collectible(laterCredit,anotherCredit),{
  creditCents:'5001',collectibleCents:'7399',creditMarks:['87654','87662'],review:false
});
assert.equal(collectible({...laterCredit,gross:'124.00'}).collectibleCents,'0');
assert.equal(collectible({...laterCredit,cancelled_by_mark:'99'}).collectibleCents,'12400');
assert.equal(collectible({...laterCredit,invoice_type:'5.2',related_marks:[]}).collectibleCents,'12400');
assert.equal(collectible({...laterCredit,issuer_vat:'111111111'}).collectibleCents,'12400');
for (const issue of [
  {related_marks:[original.mark,'99']},{invalid_related_marks:true},{counterpart_vat:'012345678'},
  {counterpart_country:'CY'},{issue_date:'2026-11-27'},{gross:'124.01'}
]) {
  const match=collectible({...laterCredit,...issue});
  assert.equal(match.collectibleCents,null);
  assert.equal(match.review,true);
}
const malformedCredit=parseMydataXml(sample.replace(invoice,creditXml.replace('124.00','NaN')));
assert.equal(malformedCredit.unreadable_credit_elements,1);
assert.equal(repeated.unreadable_credit_elements,0);
console.log('PASS: collectible amount after partial, full, later and cancelled credit notes, with ambiguous credits held for review');

const {summarizeClientReceivables}=await import('../lib/mydata-client-matches.ts');
const customerA={id:'a',name:'Αλφα',vat_country:'GR',vat_number:charged.counterpart_vat};
const customerB={id:'b',name:'Βήτα',vat_country:'GR',vat_number:'012345678'};
const receivableInvoice=(id,change={})=>({...charged,mark:id,...change});
const ledger=(collectibleCents,entries=[])=>({token:null,collectibleCents,creditCents:'0',creditMarks:[],creditReview:false,entries});
const payment=(cents,voided=false)=>({id:'example',cents,voided,received_on:'2026-12-01'});
const receivables=summarizeClientReceivables([
  receivableInvoice('1'),
  receivableInvoice('2',{issue_date:'2026-11-25'}),
  receivableInvoice('3',{counterpart_vat:customerB.vat_number}),
  receivableInvoice('4',{counterpart_vat:customerB.vat_number}),
  receivableInvoice('5',{counterpart_vat:customerB.vat_number}),
  receivableInvoice('6',{counterpart_vat:'012345679'}),
  receivableInvoice('7',{cancelled_by_mark:'900'}),
  receivableInvoice('8',{issuer_vat:'111111111',source:'received'}),
  receivableInvoice('9',{issue_date:'2026-12-08'}),
  receivableInvoice('10',{invoice_type:'5.1'}),
  receivableInvoice('11',{counterpart_vat:customerB.vat_number}),
  ...['2026-11-07','2026-11-06','2026-10-08','2026-10-07','2026-09-08','2026-09-07'].map(
    (date,index)=>receivableInvoice(String(index+12),{issue_date:date})
  ),
],charged.issuer_vat,'2026-12-07',new Map([customerA,customerB].map(
  client=>[billingVatKey(client.vat_country,client.vat_number),client]
)),{
  1:ledger('7000',[payment('1000'),payment('1000',true)]),
  2:ledger('2000'),
  3:ledger('12400',[payment('12400')]),
  4:ledger(null),
  5:ledger('2000',[payment('2100')]),
  7:ledger('90000'),8:ledger('90000'),9:ledger('90000'),10:ledger('90000'),
  11:ledger('0'),12:ledger('100'),13:ledger('200'),14:ledger('300'),
  15:ledger('400'),16:ledger('500'),17:ledger('600')
});
assert.deepEqual(receivables,{
  clients:[
    {client:customerA,balance:10100n,openInvoices:8,oldest:'2026-09-07',review:0,aging:[8100n,500n,900n,600n]},
    {client:customerB,balance:0n,openInvoices:0,oldest:null,review:2,aging:[0n,0n,0n,0n]}
  ],
  unmatched:1
});
console.log('PASS: receivables by customer after credits and receipts, grouped review items and unmatched invoices');

const {exportMydataReceivables}=await import('../lib/mydata-receivables-csv.ts');
const csvRows=[
  {...receivables.clients[0],client:{...customerA,name:' =FORMULA("test")'}},
  receivables.clients[1]
];
const receivablesCsv=exportMydataReceivables(csvRows,{
  from:'2026-09-01',to:'2026-12-07',asOf:'2026-12-07',partial:true,unmatched:1
});
const [,firstRow,reviewRow]=receivablesCsv.split('\r\n');
assert.ok(receivablesCsv.startsWith('\uFEFF'));
assert.ok(firstRow.startsWith(`"' =FORMULA(""test"")";"GR${customerA.vat_number}";"101,00";"8"`));
assert.ok(firstRow.includes('"81,00";"5,00";"9,00";"6,00"'));
assert.ok(firstRow.endsWith('"01/09/2026";"07/12/2026";"07/12/2026";"Ναι";"1"'));
assert.ok(reviewRow.includes('"";"0";"";"2";"";"";"";""'));
console.log('PASS: aging boundaries and CSV currency, period, review and spreadsheet formula escaping');
const {mydataReceivableBalance}=await import('../lib/mydata-client-matches.ts');
assert.equal(mydataReceivableBalance(charged,ledger('1000',[payment('500')]),'2026-11-30'),500n+500n);
assert.equal(mydataReceivableBalance(charged,ledger('1000',[payment('500')]),'2026-12-01'),500n);
const linkedStatement=(await import('../lib/city-client-statement.ts')).buildClientStatement({
 invoices:[],asOf:'2026-12-10',issuerVat:null,complete:true,notice:null,
 receipts:[{...payment('500'),invoice_mark:'31',financial_payment_id:'city1'}],
 city:[{id:'city1',category:'payment',kind:'city',date:'2026-12-01',cents:'900',currency:'EUR',mark:'31'}]
});
assert.equal(linkedStatement.movements.length,1);
assert.equal(linkedStatement.movements[0].cents,'900');
assert.equal(linkedStatement.received,500n);

const {syncRange} = await import('../lib/mydata-diagnostics.ts');
assert.deepEqual(syncRange('2026-12-18T14:24:41Z'),{from:'2026-11-18',to:'2026-12-18'});
assert.deepEqual(syncRange('2026-03-31T21:15:00Z'),{from:'2026-03-02',to:'2026-04-01'});
for (const zone of ['Z','+02:00','-14:00']) {
  const padded = sample.replace('2026-11-28','2026-11-28'+zone)
    .replace('124.00','+124.0000').replace('24.00</','24.000</');
  assert.deepEqual(parseMydataXml(padded).invoices, parsed.invoices);
}
assert.deepEqual(repeated.field_issues,{mark:1,issueDate:1});
assert.deepEqual(parseMydataXml(sample.replace('2026-11-28','2026-11-28+14:01')).field_issues,{issueDate:1});
const malformed = parseMydataXml(sample.replace(/<inv:issuer>.*?<\/inv:issuer>/,'')
  .replace('100.00','100.0001').replace('24.00','secret').replace('124.00','')
  .replace('>2.1<','><'));
assert.deepEqual(malformed.field_issues,{issuerVat:1,net:1,vat:1,gross:1,invoiceType:1});
assert.equal(malformed.invoices.length,0);
const diagnosticBatch = await collectMydataPages(repeated,async()=>({...repeated,continuation:null}),
  Date.now()+1000);
assert.deepEqual(diagnosticBatch.fieldIssues,{mark:2,issueDate:2});
assert.equal(diagnosticBatch.unreadableInvoices,4);
assert.equal(diagnosticBatch.identical,3);
assert.equal(diagnosticBatch.invoices.length,1);
assert.equal(diagnosticBatch.excludedMalformed-diagnosticBatch.identical,4);
const {crossSourceConflicts} = await import('../lib/mydata-client-matches.ts');
assert.equal(crossSourceConflicts(parsed.invoices, repeated.invoices),0);
assert.equal(crossSourceConflicts(parsed.invoices, [{...original,gross:'125.00'}]),1);

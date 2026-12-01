import assert from 'node:assert/strict';
import { parseMydataXml } from '../lib/mydata-parser.ts';
// Synthetic fixture only; no real tax IDs, credentials or AADE calls.
const sample = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<req:RequestedDoc xmlns:req=\"https://www.aade.gr/myDATA/invoices/v1.0\" xmlns:inv=\"https://www.aade.gr/myDATA/invoices/v1.0\">\n <req:invoicesDoc>\n  <inv:invoice>\n   <inv:uid>fixture1</inv:uid><inv:mark>123456789012345</inv:mark>\n   <inv:issuer><inv:vatNumber>123456789</inv:vatNumber><inv:country>GR</inv:country></inv:issuer>\n   <inv:counterpart><inv:vatNumber>987654321</inv:vatNumber><inv:country>GR</inv:country><inv:name>Sample Co</inv:name></inv:counterpart>\n   <inv:invoiceHeader><inv:series>A</inv:series><inv:aa>17</inv:aa><inv:issueDate>2026-11-28</inv:issueDate><inv:invoiceType>2.1</inv:invoiceType></inv:invoiceHeader>\n   <inv:invoiceSummary><inv:totalNetValue>100.00</inv:totalNetValue><inv:totalVatAmount>24.00</inv:totalVatAmount><inv:totalGrossValue>124.00</inv:totalGrossValue></inv:invoiceSummary>\n  </inv:invoice>\n </req:invoicesDoc>\n <req:cancelledInvoicesDoc><req:cancelledInvoice><req:invoiceMark>1</req:invoiceMark><req:cancellationMark>2</req:cancellationMark></req:cancelledInvoice></req:cancelledInvoicesDoc>\n <req:continuationToken><req:nextPartitionKey>p1</req:nextPartitionKey><req:nextRowKey>r1</req:nextRowKey></req:continuationToken>\n</req:RequestedDoc>";
const parsed=parseMydataXml(sample);
assert.equal(parsed.total_invoice_elements,1);
assert.equal(parsed.skipped_invoice_elements,0);
assert.deepEqual(parsed.invoices.map(x=>[x.mark,x.counterpart_name,x.gross]),[['123456789012345','Sample Co','124.00']]);
assert.deepEqual(parsed.continuation,{nextPartitionKey:'p1',nextRowKey:'r1'});
assert.deepEqual(parsed.cancellations,[{invoice_mark:'1',cancellation_mark:'2'}]);
assert.throws(()=>parseMydataXml('<!DOCTYPE x><RequestedDoc/>'),/UNSAFE_XML_RESPONSE/);
assert.throws(()=>parseMydataXml('<RequestedDoc>'),/INVALID_MYDATA_XML/);
assert.throws(()=>parseMydataXml('<unexpected/>'),/UNEXPECTED_MYDATA_SCHEMA/);
assert.equal(parseMydataXml('<RequestedDoc/>').total_invoice_elements,0);
console.log('PASS: Namespaced myDATA XML parsing, cancellation, paging and unsafe XML denials');

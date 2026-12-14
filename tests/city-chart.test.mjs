import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collectionBars} from '../lib/city-chart.ts';
const sample=(day,currency='EUR')=>({day,currency,bank:'12345678901234567',nexi:'25',manual:'10'});
test('Athens seven day window spans the year boundary without mixing currencies',()=>{
 const bars=collectionBars([sample('2025-12-29'),sample('2026-01-02','USD')],'EUR','2026-01-02',false);
 assert.equal(bars.length,7);
 assert.equal(bars[0].start,'2025-12-27');
 assert.equal(bars[2].total,12345678901234602n);
 assert.equal(bars[6].total,0n);
});
test('month buckets cover all dates, including leap day, exactly once',()=>{
 const bars=collectionBars(Array.from({length:29},(_,i)=>sample('2024-02-'+String(i+1).padStart(2,'0'))),'EUR','2024-02-29',true);
 assert.equal(bars.at(-1).end,'2024-02-29');
 assert.equal(bars.reduce((sum,b)=>sum+b.total,0n),29n*12345678901234602n);
 assert.equal(collectionBars([],'EUR','2024-03-01',true).length,1);
});

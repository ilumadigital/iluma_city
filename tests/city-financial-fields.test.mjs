import assert from 'node:assert/strict';
import test from 'node:test';
import { agreementTotals, installmentPlan } from '../lib/city-financial-fields.ts';

const row = (value,basis='percent',other={}) => ({label:value,basis,value,...other});

test('project installments use exact minor units and deterministic rounding',()=>{
  const plan=installmentPlan(300000n,[row('40'),row('30'),row('30')]);
  assert.deepEqual(plan.map(entry=>entry.amountCents),['120000','90000','90000']);
  const small=installmentPlan(100n,[row('33.33'),row('33.33'),row('33.34')]);
  assert.deepEqual(small.map(entry=>entry.amountCents),['33','33','34']);
  const mixed=installmentPlan(1050n,[row('25'),row('7.87','fixed')]);
  assert.deepEqual(mixed.map(entry=>entry.amountCents),['263','787']);
  assert.throws(()=>installmentPlan(300000n,[row('40'),row('30'),row('29.99')]),/άθροισμα/);
  assert.throws(()=>installmentPlan(1n,[row('50'),row('50')]),/ένα λεπτό/);
});

test('a scheduled installment can be activated by its due date',()=>{
  assert.equal(installmentPlan(100n,[], '2026-12-15')[0].dueOn,'2026-12-15');
  const scheduled=installmentPlan(100n,[row('50'),row('50','percent',{activateOn:'2026-12-14',dueOn:'2026-12-15'})]);
  assert.equal(scheduled[1].activateOn,'2026-12-14');
  assert.throws(()=>installmentPlan(100n,[row('50'),row('50','percent',{activateOn:'2026-12-16',dueOn:'2026-12-15'})]),/λήξη/);
});

test('VAT inclusion and exclusion yield the same payable when values agree',()=>{
  const expected={netCents:'10000',vatCents:'2400',totalCents:'12400'};
  assert.deepEqual(agreementTotals('124','24',true),expected);
  assert.deepEqual(agreementTotals('100','24',false),expected);
  assert.throws(()=>agreementTotals('10','24',true),/ΦΠΑ/);
});

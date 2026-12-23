import type {FinancialTotals} from './city-financial-types';
import {statementMoney} from './city-client-statement';

export type Party = {name:string;vat:string;address:string;city:string;email:string;phone:string};
export type Movement = {
  day:string;description:string;currency:string;total:string;paid:string;credit:string;balance:string;
};
export type StatementView = {
  issuer:Party;customer:Party;today:string;
  groups:Array<{totals:FinancialTotals;rows:Movement[];banks:{name:string;iban:string;beneficiary:string;bic:string}[]}>;
};
export const heading='Καρτέλα πελάτη / Customer Statement';
export const summaryLabels=['Συνολικό ποσό εργασιών','Πιστωτικό πελάτη','Χρεωστικό υπόλοιπο'];
export const columns=['Ημερομηνία','Περιγραφή','Σύνολο','Πληρωμένο','Πιστωτικό','Υπόλοιπο'];
export const dateLabel=(d:string)=>d.split('-').reverse().join('/');
export const money=(cents:string,currency:string)=>statementMoney(BigInt(cents),currency).replace(/[\u00a0\u202f]/g,' ');
export const figures=(t:FinancialTotals)=>[t.agreed_cents,t.credit_cents,t.open_cents];
export const future=(t:FinancialTotals)=>'Μελλοντικό υπόλοιπο εκτός απαιτητού ποσού · '+money(t.future_cents,t.currency);
export const summaryText=(t:FinancialTotals)=>figures(t).map((v,i)=>summaryLabels[i]+'   '+money(v,t.currency)).concat(future(t)).join('\n');
export const contacts=(p:Party)=>[
  'ΑΦΜ '+(p.vat||'—'),[p.address,p.city].filter(Boolean).join(' · ')||'—',
  [p.email,p.phone].filter(Boolean).join(' · ')||'—'
];
export const values=(m:Movement)=>[m.total,m.paid,m.credit,m.balance];
export const bankLine=(b:StatementView['groups'][number]['banks'][number])=>
  [b.name,'IBAN '+b.iban,b.bic&&'BIC '+b.bic,b.beneficiary].filter(Boolean).join('  ·  ');


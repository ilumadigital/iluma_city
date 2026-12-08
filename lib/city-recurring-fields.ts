import { financialAmount, financialCurrency, financialDate, financialId, financialText, FinancialInputError } from './city-financial-fields.ts';

export function advanceBillingDate(date:string,months:number,anchor:number) {
  const [year,month]=date.split('-').map(Number);
  const target=new Date(Date.UTC(year,month-1+months,1));
  const lastDay=new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth()+1,0)).getUTCDate();
  target.setUTCDate(Math.min(anchor,lastDay));
  return target.toISOString().slice(0,10);
}

function numberInRange(value:unknown,min:number,max:number,label:string) {
  if (typeof value!=='number' && (typeof value!=='string'||!/^\d{1,2}$/.test(value)))
    throw new FinancialInputError('Έλεγξε το πεδίο «'+label+'».');
  const number=Number(value);
  if (!Number.isInteger(number)||number<min||number>max) throw new FinancialInputError('Έλεγξε το πεδίο «'+label+'».');
  return number;
}

export function subscriptionInput(raw:Record<string,unknown>) {
  const kind=raw.kind;
  if (kind!=='domain'&&kind!=='hosting'&&kind!=='recurring') throw new FinancialInputError('Επίλεξε τύπο υπηρεσίας.');
  const nextDueOn=financialDate(raw.nextDueOn,'Επόμενη πληρωμή',true)!;
  const startsOn=financialDate(raw.startsOn,'Έναρξη',true)!;
  const expiresOn=financialDate(raw.expiresOn,'Λήξη',kind!=='recurring');
  if (nextDueOn<startsOn||expiresOn&&expiresOn<nextDueOn)
    throw new FinancialInputError('Έλεγξε τη σειρά των ημερομηνιών.');
  const reminderText=financialText(raw.reminders,39,'Ημέρες υπενθύμισης');
  const reminderDays=reminderText ? [...new Set(reminderText.split(',').map(value=>numberInRange(value.trim(),0,90,'Ημέρες υπενθύμισης')))].sort((a,b)=>b-a)
    : kind==='recurring'?[10,5,3,0]:[30,15,7,3,1,0];
  if (reminderDays.length>10) throw new FinancialInputError('Επιτρέπονται έως 10 ημερομηνίες ειδοποιήσεων.');
  const total=financialAmount(raw.total,'Πληρωτέο ποσό');
  const vat=financialAmount(raw.vat,'ΦΠΑ',true);
  if (vat>total) throw new FinancialInputError('Ο ΦΠΑ υπερβαίνει το πληρωτέο ποσό.');
  const recipientEmail=financialText(raw.recipientEmail,254,'Email παραλήπτη');
  if (recipientEmail&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(recipientEmail)) throw new FinancialInputError('Έλεγξε το email.');
  return {
    id:financialId(raw.id),clientId:financialId(raw.clientId),kind,
    title:financialText(raw.title,125,'Υπηρεσία',true),category:financialText(raw.category,100,'Κατηγορία'),
    provider:financialText(raw.provider,120,'Πάροχος'),domain:financialText(raw.domain,253,'Domain'),
    description:financialText(raw.description,2000,'Περιγραφή'),notes:financialText(raw.notes,1000,'Σημειώσεις'),
    recipientEmail:recipientEmail||null,currency:financialCurrency(raw.currency),
    totalCents:String(total),vatCents:String(vat),costCents:raw.cost?String(financialAmount(raw.cost,'Κόστος',true)):null,
    startsOn,expiresOn,nextDueOn,reminderDays,pausePending:raw.pausePending===true,
    billingMonths:numberInRange(raw.months,1,36,'Συχνότητα'),
    billingDay:raw.billingDay ? numberInRange(raw.billingDay,1,31,'Ημέρα πληρωμής') : Number(nextDueOn.slice(-2))
  };
}

export type SubscriptionInput = ReturnType<typeof subscriptionInput>;

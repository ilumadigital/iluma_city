import {
  agreementInput, financialEmail, FinancialInputError, financialAmount, financialCurrency, financialDate,
  financialId, financialText, financialVersion
} from './city-financial-fields';

export function financialAction(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new FinancialInputError('Μη έγκυρα στοιχεία.');
  const raw = value as Record<string, unknown>;
  const clientId = financialId(raw.clientId);
  const destination = () => raw.deliveryEmail===undefined ? {} : {deliveryEmail:financialEmail(raw.deliveryEmail,true)!};
  switch (raw.action) {
    case 'save': {
      const id = raw.id ? financialId(raw.id) : null;
      const version = id ? financialVersion(raw.version) : null;
      const intent = raw.intent;
      if (intent !== 'draft' && intent !== 'finalize') throw new FinancialInputError('Μη έγκυρη ενέργεια.');
      const contract=financialText(raw.contract,1000,'Σύνδεσμος συμφωνητικού');
      if(contract){
        let url;
        try{url=new URL(contract)}catch{throw new FinancialInputError('Έλεγξε τον σύνδεσμο συμφωνητικού.')}
        if(url.protocol!=='https:'||url.username||url.password)throw new FinancialInputError('Χρησιμοποίησε ασφαλή σύνδεσμο HTTPS.');
      }
      let priorDeposit;
      if (raw.priorDeposit !== undefined) {
        const deposit = raw.priorDeposit;
        if (intent !== 'finalize' || !deposit || typeof deposit !== 'object' || Array.isArray(deposit) ||
            !('receivedOn' in deposit) || !('amount' in deposit))
          throw new FinancialInputError('Η κατάθεση χρειάζεται οριστικοποίηση της συμφωνίας.');
        priorDeposit = {
          receivedOn: financialDate(deposit.receivedOn,'Ημερομηνία κατάθεσης',true)!,
          amountCents: String(financialAmount(deposit.amount,'Ποσό κατάθεσης')),
        };
      }
      const marks=raw.invoiceMarks;
      if(marks!==undefined && (intent!=='finalize'||(!priorDeposit&&raw.historical!==true)||raw.currency!=='EUR'||
        !Array.isArray(marks)||!marks.length||marks.length>100||!marks.some(Boolean)||
        marks.some(m=>m!==null&&(typeof m!=='string'||!/^[1-9]\d{0,19}$/.test(m)))))
        throw new FinancialInputError('Έλεγξε τις επιλογές αντιστοίχισης.');
      return { action: raw.action, clientId, id, version, ...destination(), ...(marks?{invoiceMarks:marks as (string|null)[]}:{}), ...(priorDeposit?{priorDeposit}:{}), ...(contract?{contract}:{}),intent, ...(raw.noEmail===true?{noEmail:true}:{}),...(raw.resolution==='approve'||raw.resolution==='fallback'?{resolution:String(raw.resolution)}:{}),agreement: agreementInput(raw) };
    }
    case 'revise_pending': {
      if(!Array.isArray(raw.rows)||!raw.rows.length||raw.rows.length>100)throw new FinancialInputError('Έλεγξε τις δόσεις.');
      return {action:raw.action,clientId,id:financialId(raw.id),version:financialVersion(raw.version),
        rows:raw.rows.map(row=>({id:financialId(row?.id),label:financialText(row?.label,120,'Ονομασία',true),
          amountCents:String(financialAmount(row?.amount,'Ποσό')),dueOn:financialDate(row?.dueOn,'Λήξη'),
          description:financialText(row?.description,1000,'Περιγραφή')}))};
    }
    case 'email_installment':
      return {
        action: raw.action, clientId, receivableId: financialId(raw.receivableId),
        documentId: financialId(raw.documentId), previous: raw.previous === null ? null : financialId(raw.previous),
        remaining: financialText(raw.remaining, 24, 'Υπόλοιπο', true),
        deliveryEmail: financialEmail(raw.deliveryEmail, true)!,
      };
    case 'activate':
      return { action: raw.action, clientId,...destination(),...(raw.noEmail===true?{noEmail:true}:{}), receivableId: financialId(raw.receivableId) };
    case 'change_link': {
      if (raw.intent!=='revoke'&&raw.intent!=='renew') throw new FinancialInputError('Μη έγκυρη ενέργεια συνδέσμου.');
      const days = raw.days??60;
      if (typeof days!=='number'||!Number.isInteger(days)||days<1||days>365)
        throw new FinancialInputError('Η ισχύς του συνδέσμου πρέπει να είναι από 1 έως 365 ημέρες.');
      return {action:raw.action,clientId,receivableId:financialId(raw.receivableId),intent:raw.intent,days};
    }
    case 'collect': {
      const method = raw.method;
      if (method !== 'bank_transfer' && method !== 'cash' && method !== 'other')
        throw new FinancialInputError('Επίλεξε τρόπο είσπραξης.');
      return {
        action: raw.action, clientId, method, ...destination(),
        currency: financialCurrency(raw.currency),
        amountCents: String(financialAmount(raw.amount, 'Είσπραξη')),
        receivedOn: financialDate(raw.receivedOn, 'Είσπραξη', true)!,
        reference: financialText(raw.reference, 160, 'Αναφορά πληρωμής'),
        notes: financialText(raw.notes, 1000, 'Σημειώσεις είσπραξης'),
        receivableId: raw.receivableId ? financialId(raw.receivableId) : null,
        sendReceipt: raw.sendReceipt===true || raw.sendReceipt==='on'
      };
    }
    case 'allocate':
      return {
        action: raw.action, clientId, paymentId: financialId(raw.paymentId),
        receivableId: financialId(raw.receivableId),
        amountCents: String(financialAmount(raw.amount, 'Κατανομή'))
      };
    case 'reverse':
      return {
        action: raw.action, clientId, paymentId: financialId(raw.paymentId),
        receivedOn: financialDate(raw.receivedOn, 'Αντιλογισμός', true)!,
        reason: financialText(raw.reason, 1000, 'Αιτιολογία', true)
      };
    default:
      throw new FinancialInputError('Μη έγκυρη ενέργεια.');
  }
}
export type FinancialAction = ReturnType<typeof financialAction>;

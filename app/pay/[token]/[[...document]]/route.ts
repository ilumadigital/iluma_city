import { randomBytes } from 'node:crypto';
import { type NextRequest } from 'next/server';
import { bankAccounts, bankMaxBytes, bankUploadEnabled, submitBankTransfer, validatedBankPdf } from '@/lib/city-bank-transfers';
import { cityStagingMailpitEnabled } from '@/lib/city-staging-preview';
import { centsInput, financialAmount, FinancialInputError } from '@/lib/city-financial-fields';
import { getFinancialDocument, pdfResponse, persistDocumentPdf } from '@/lib/city-financial-documents';
import { nexiCheckoutConfig, nexiCheckoutIncludes, nexiLiveMaxCents, nexiResultPath, trustedCheckoutUrl } from '@/lib/city-nexi-live';
import { beginNexiPayment } from '@/lib/city-nexi-live-payments';
import { paymentChoice, escapeHtml, paymentPortalConfig, readPublicRequest, verifyPaymentLink } from '@/lib/city-payment-links';
import { paymentHtml as html } from '@/lib/city-payment-page';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const euros=(cents:bigint)=>new Intl.NumberFormat('el-GR',{style:'currency',currency:'EUR'}).format(Number(cents)/100);

export async function GET(req:NextRequest,{params}:{params:Promise<{token:string;document?:string[]}>}) {
  const config = paymentPortalConfig();
  const unavailable = () => html('Ο σύνδεσμος δεν είναι διαθέσιμος','<p>Ελέγξτε τον σύνδεσμο ή επικοινωνήστε με την ILUMA.</p>',404);
  if (process.env.CITY_CRM_ENABLED!=='true' || !config || req.headers.get('host')!==config.origin.host) return unavailable();
  const {token,document} = await params;
  if (document && (document.length!==1 || document[0]!=='pdf')) return unavailable();
  const nonce = verifyPaymentLink(token,config);
  if (!nonce) return unavailable();

  try {
    return await withCityTenant(config.actor,config.org,'finance',async (db,org)=>{
      const request = await readPublicRequest(db,org,nonce);
      if (!request) return unavailable();
      if (document) {
        const file = await getFinancialDocument(db,org,request.id);
        if (!file) return unavailable();
        return pdfResponse(await persistDocumentPdf(db,org,file),file.kind);
      }
      const staging = cityStagingMailpitEnabled();
      const s = request.snapshot;
      const e = escapeHtml;
      const money = (cents:string) => e(new Intl.NumberFormat('el-GR',{style:'currency',currency:s.currency}).format(Number(cents)/100));
      const balance = BigInt(s.amountCents)-BigInt(request.paidCents);
      const base = '/pay/'+e(token);
      const step = req.nextUrl.searchParams.get('step') ?? 'overview';
      const bankId = req.nextUrl.searchParams.get('bank');
      const accounts = balance>BigInt(0)&&bankUploadEnabled() ? await bankAccounts(db,org,s.currency) : [];
      const {rows:[pending]} = await db.query<{declared_cents:string|null}>(`
        SELECT declared_cents::text FROM city_crm.financial_bank_submissions
        WHERE organization_id=$1 AND request_id=$2 AND state='pending' LIMIT 1
      `,[org,request.requestId]);
      const banner = staging?'<div class="notice"><strong>Δοκιμαστικό περιβάλλον</strong><p>Χρησιμοποιήστε εικονικό καταθετήριο. Μην πραγματοποιήσετε πραγματική μεταφορά.</p></div>':'';
      const context = '<p class="muted">'+e(s.clientName)+' · '+e(request.number)+'</p><p><strong>'+e(s.projectTitle||s.itemLabel)+'</strong><br>'+e(s.itemLabel)+'</p>';
      const back = '<p><a class="secondary" href="'+base+'">← Επιστροφή στο αίτημα</a></p>';
      const bankList = base+'?step=banks';
      const remaining = money(String(balance>BigInt(0)?balance:BigInt(0)));
      const pendingNotice = pending?'<div class="notice" role="status"><strong>Καταθετήριο σε αναμονή επιβεβαίωσης</strong><p>Η ILUMA θα ελέγξει την τραπεζική μεταφορά σας. Το υπόλοιπο ενημερώνεται μόνο μετά την επιβεβαίωση.</p>'+
        (pending.declared_cents?'<p>Δηλωθέν ποσό: '+money(pending.declared_cents)+'</p>':'')+'<p>Μην υποβάλετε το ίδιο καταθετήριο ξανά.</p></div>':'';

      const choice=await paymentChoice(db,org,request.requestId);
      const waitingBank=Boolean(pending)||choice.bank;
      const waitingNotice=choice.card?'<div class="notice" role="status">Υπάρχει συναλλαγή με κάρτα σε εξέλιξη. Ελέγξτε την κατάστασή της πριν επιλέξετε άλλο τρόπο πληρωμής.</div>':'';
      if (step!=='overview'&&(waitingBank||choice.card&&step!=='card'))
        return html('Αναμονή επιβεβαίωσης',banner+context+pendingNotice+waitingNotice+back,409);
      const checkout = s.currency==='EUR' && !staging ? nexiCheckoutConfig() : null;
      const card = checkout && nexiCheckoutIncludes(checkout,request.id) ? checkout : null;
      if (step==='card') {
        if (!card || balance<=BigInt(0)) return unavailable();
        const {rows:[attempt]}=await db.query<{
          order_id:string; checkout_url:string|null; checkout_nonce:string; amount_cents:string;
        }>(`
          SELECT order_id,checkout_url,checkout_nonce,amount_cents FROM city_crm.nexi_live_attempts
          WHERE organization_id=$1 AND request_id=$2 AND closed_at IS NULL
        `,[org,request.requestId]);
        if (attempt) {
          const resume=attempt.checkout_url
            ? '<p><a class="primary" href="'+e(trustedCheckoutUrl(card,attempt.checkout_url))+'">Συνέχεια στη Nexi</a></p>'
            : `<form action="${base}/card" method="post">
                <input type="hidden" name="amount" value="${e(centsInput(attempt.amount_cents))}">
                <input type="hidden" name="submission" value="${e(attempt.checkout_nonce)}">
                <button type="submit">Συνέχεια προσπάθειας</button>
              </form>`;
          return html('Πληρωμή σε εξέλιξη',context+resume+
            '<p><a class="secondary" href="'+nexiResultPath+'?ref='+e(attempt.order_id)+'">Κατάσταση πληρωμής</a></p>'+back,200,'same-origin');
        }
        return html('Πληρωμή με κάρτα',context+'<p>Πληρωτέο υπόλοιπο '+remaining+'</p>'+
          `<form action="${base}/card" method="post">
            <label>Ποσό πληρωμής (EUR)<input name="amount" type="text" inputmode="decimal" maxlength="20" value="${e(centsInput(String(balance)))}" required></label>
            <button type="submit">Έλεγχος ποσού</button>
          </form>`+back,200,'same-origin');
      }
      if (!['overview','banks','bank','upload'].includes(step)) return unavailable();
      if (step!=='overview' && (balance<=BigInt(0)||pending||!accounts.length)) {
        return html('Κατάσταση αιτήματος',banner+context+pendingNotice+
          (balance<=BigInt(0)?'<p>Το αίτημα έχει εξοφληθεί.</p>':!pending?'<p>Η τραπεζική μεταφορά δεν είναι διαθέσιμη.</p>':'')+back,409);
      }
      if (step==='banks') {
        return html('Επιλέξτε τράπεζα',banner+'<p class="step">Τραπεζική μεταφορά · Βήμα 1 από 3</p>'+context+
          '<p>Επιλέξτε τον λογαριασμό στον οποίο θα πραγματοποιήσετε την κατάθεση.</p>'+
          accounts.map(account=>'<a class="method" href="'+base+'?step=bank&amp;bank='+e(account.id)+'"><span><strong>'+e(account.name)+
            '</strong><small>'+e(account.currency)+' · '+e(account.beneficiary)+'</small></span><span aria-hidden="true">→</span></a>').join('')+back);
      }
      if (step==='bank'||step==='upload') {
        const account=accounts.find(row=>row.id===bankId);
        if (!account) return unavailable();
        const accountUrl=base+'?step=bank&amp;bank='+e(account.id);
        const uploadUrl=base+'?step=upload&amp;bank='+e(account.id);
        const copyField=(id:string,label:string,value:string)=>'<label for="'+id+'">'+e(label)+
          '</label><div class="copy-row"><input id="'+id+'" readonly value="'+e(value)+'" aria-label="'+e(label)+'">'+
          '<button type="button" data-copy="'+id+'" aria-label="Αντιγραφή: '+e(label)+'">Αντιγραφή</button></div>';
        if(step==='bank') {
          return html('Στοιχεία τραπεζικής μεταφοράς',banner+'<p class="step">Τραπεζική μεταφορά · Βήμα 2 από 3</p>'+context+
            '<h2>'+e(account.name)+'</h2><div class="bank-details">'+copyField('beneficiary','Δικαιούχος',account.beneficiary)+
            copyField('iban','IBAN',account.iban)+(account.bic?copyField('bic','SWIFT / BIC',account.bic):'')+
            copyField('amount','Προτεινόμενο ποσό',new Intl.NumberFormat('el-GR',{minimumFractionDigits:2,maximumFractionDigits:2,useGrouping:false}).format(Number(balance)/100))+
            copyField('reference','Αιτιολογία κατάθεσης',request.number)+'</div><p id="copy-status" class="muted" role="status" aria-live="polite"></p>'+
            (account.instructions?'<p class="description">'+e(account.instructions)+'</p>':'')+
            '<p>Αφού ολοκληρώσετε την τραπεζική μεταφορά, ανεβάστε το καταθετήριό σας για να επιβεβαιώσουμε την πληρωμή.</p>'+
            '<a class="primary" href="'+uploadUrl+'">Ολοκλήρωσα την κατάθεση</a><p><a class="secondary" href="'+bankList+'">← Επιλογή άλλης τράπεζας</a></p>',200,'no-referrer',true);
        }
        // Native form POST must keep the same-origin Origin header.
        return html('Υποβολή καταθετηρίου',banner+'<p class="step">Τραπεζική μεταφορά · Βήμα 3 από 3</p>'+context+
          '<p>'+e(account.name)+' · Πληρωτέο υπόλοιπο '+remaining+'</p>'+
          `<form action="${base}/deposit" method="post" enctype="multipart/form-data">
            <input type="hidden" name="bank" value="${e(account.id)}">
            <label>Καταθετήριο PDF (έως 4 MB)<input type="file" name="pdf" accept="application/pdf" required></label>
            <label>Ποσό που καταθέσατε (${e(s.currency)})<input type="text" name="amount" inputmode="decimal" maxlength="20" required></label>
            <label>Ημερομηνία κατάθεσης<input type="date" name="date"></label>
            <label>Ονοματεπώνυμο καταθέτη<input type="text" name="depositor" maxlength="160" autocomplete="name"></label>
            <label>Σημειώσεις (προαιρετικά)<textarea name="notes" maxlength="1000" rows="3"></textarea></label>
            <p class="muted">Η υποβολή δεν αποτελεί επιβεβαίωση πληρωμής.</p>
            <button type="submit">Υποβολή καταθετηρίου</button>
          </form><p><a class="secondary" href="${accountUrl}">← Στοιχεία τράπεζας</a></p>`,200,'same-origin');
      }
      return html('Αίτημα πληρωμής',banner+context+
        (s.itemDescription?'<p class="description">'+e(s.itemDescription)+'</p>':'')+
        (s.dueOn?'<p class="muted">Ημερομηνία πληρωμής: '+e(s.dueOn.split('-').reverse().join('/'))+'</p>':'')+
        '<div class="amount-panel"><span class="muted">ΠΛΗΡΩΤΕΟ ΥΠΟΛΟΙΠΟ</span><strong class="amount-large">'+remaining+'</strong>'+
        '<dl><div><dt>Αρχικό ποσό</dt><dd>'+money(s.amountCents)+'</dd></div><div><dt>Εισπράχθηκε</dt><dd>'+money(request.paidCents)+'</dd></div></dl></div>'+
        '<p><a class="secondary" href="'+base+'/pdf">Λήψη προτιμολογίου PDF</a></p>'+pendingNotice+waitingNotice+
        (balance<=BigInt(0)?'<div class="notice"><strong>Το αίτημα έχει εξοφληθεί.</strong></div>':
          waitingBank?'':'<h2>Τρόποι πληρωμής</h2>'+
          (card?'<a class="method" href="'+base+'?step=card"><span><strong>Πληρωμή με κάρτα</strong><small>Ασφαλής πληρωμή στη Nexi.</small></span><span aria-hidden="true">→</span></a>':
            '<div class="method unavailable"><span><strong>Πληρωμή με κάρτα</strong><small>Προς το παρόν μη διαθέσιμη σε δημόσια αιτήματα.</small></span></div>')+
          (accounts.length&&!waitingBank&&!choice.card?'<a class="method" href="'+bankList+'"><span><strong>Τραπεζική μεταφορά</strong><small>Επιλέξτε τράπεζα και υποβάλετε καταθετήριο.</small></span><span aria-hidden="true">→</span></a>':
            !pending&&!card?'<p>Για την εξόφληση, επικοινωνήστε με την ILUMA.</p>':'')));

    });
  } catch {
    return html('Προσωρινή αδυναμία ανάκτησης','<p>Δοκιμάστε ξανά σε λίγο.</p>',503);
  }
}

export async function POST(req:NextRequest,{params}:{params:Promise<{token:string;document?:string[]}>}) {
  const config = paymentPortalConfig();
  const {token,document} = await params;
  if (process.env.CITY_CRM_ENABLED!=='true'||!config||
      req.headers.get('host')!==config.origin.host||req.headers.get('origin')!==config.origin.origin||
      document?.length!==1) return html('Ο σύνδεσμος δεν είναι διαθέσιμος','',404);
  const nonce = verifyPaymentLink(token,config);
  if (!nonce) return html('Ο σύνδεσμος δεν είναι διαθέσιμος','',404);
  if (document[0]==='card') return postCard(req,nonce,token);
  if (document[0]!=='deposit'||!bankUploadEnabled()) return html('Ο σύνδεσμος δεν είναι διαθέσιμος','',404);
  const e=escapeHtml;
  const back='<p><a href="/pay/'+e(token)+'">Επιστροφή στο αίτημα</a></p>';
  const contentType = req.headers.get('content-type');
  const contentLength = req.headers.get('content-length');
  if (!contentType?.startsWith('multipart/form-data;')||!contentLength||!/^\d{1,8}$/.test(contentLength)||
      Number(contentLength)>bankMaxBytes+24*1024)
    return html('Ελέγξτε το αρχείο','<p>Χρησιμοποιήστε PDF έως 4 MB.</p>'+back,413);
  try {
    const active = await withCityTenant(config.actor,config.org,'finance',(db,org)=>readPublicRequest(db,org,nonce));
    if (!active) return html('Ο σύνδεσμος δεν είναι διαθέσιμος','',404);
    if (BigInt(active.paidCents)>=BigInt(active.snapshot.amountCents)) return html('Το αίτημα έχει εξοφληθεί',back,409);
    const fields = await req.formData();
    const pdf = await validatedBankPdf(fields.get('pdf'));
    const result = await withCityTenant(config.actor,config.org,'finance',(db,org)=>submitBankTransfer(db,org,nonce,fields,pdf));
    return html(result.created?'Λάβαμε το καταθετήριό σας!':'Δεν δημιουργήθηκε νέο καταθετήριο',
      (result.created?'<div class="notice" role="status"><strong>Αναμονή επιβεβαίωσης</strong><p>Η οικονομική μας ομάδα θα ελέγξει την τραπεζική μεταφορά. Το υπόλοιπο ενημερώνεται μόνο μετά την επιβεβαίωση.</p></div>':
        '<p>Υπάρχει ήδη υποβολή για το ίδιο αρχείο ή εκκρεμεί έλεγχος. Ελέγξτε την κατάσταση του αιτήματος.</p>')+
      '<p class="muted">Αναφορά: '+e(active.number)+'</p>'+back,result.created?201:200);
  } catch (issue) {
    if (issue instanceof FinancialInputError||issue instanceof CityAccessError)
      return html('Ελέγξτε την υποβολή','<p>'+e(issue.message)+'</p>'+back,issue instanceof CityAccessError?issue.status:400);
    return html('Προσωρινή αδυναμία υποβολής',back,503);
  }
}

async function postCard(req:NextRequest,nonce:string,token:string) {
  const config=nexiCheckoutConfig();
  if (!config) return html('Η πληρωμή με κάρτα δεν είναι διαθέσιμη','',404);
  const base='/pay/'+escapeHtml(token);
  const back='<p><a class="secondary" href="'+base+'?step=card">← Επιστροφή στην πληρωμή με κάρτα</a></p>';
  const length=req.headers.get('content-length')??'';
  if (!/^\d{1,4}$/.test(length) || Number(length)>1024 ||
      req.headers.get('content-type')?.split(';',1)[0].trim()!=='application/x-www-form-urlencoded')
    return html('Ελέγξτε τα στοιχεία πληρωμής',back,400);
  try {
    const form=await req.formData();
    const cents=financialAmount(form.get('amount'),'Πληρωμή');
    if (cents>nexiLiveMaxCents) throw new FinancialInputError('Το ποσό υπερβαίνει το διαθέσιμο όριο.');
    const submission=form.get('submission');
    if (typeof submission==='string') {
      const url=await beginNexiPayment(config,nonce,submission,cents);
      return html('Συνέχεια στη Nexi','<p>Ποσό πληρωμής '+euros(cents)+'</p>'+
        '<p><a class="primary" href="'+escapeHtml(url)+'">Μετάβαση στη Nexi</a></p>'+back);
    }

    const active=await withCityTenant(config.actor,config.org,'finance',async(db,org)=>{
      const item=await readPublicRequest(db,org,nonce);
      if (item) {
        const choice=await paymentChoice(db,org,item.requestId);
        if(choice.bank||choice.card)throw new CityAccessError(409,'Υπάρχει ήδη πληρωμή σε αναμονή. Επιστρέψτε στο αίτημα.');
      }
      return item;
    });
    if (!active || active.kind!=='proforma' || active.snapshot.currency!=='EUR' ||
        !nexiCheckoutIncludes(config,active.id))
      return html('Το αίτημα δεν είναι διαθέσιμο','',404);
    const balance=BigInt(active.snapshot.amountCents)-BigInt(active.paidCents);
    if (balance<=BigInt(0)) return html('Το αίτημα έχει εξοφληθεί',back,409);
    const left=balance-cents;
    const notice=left>BigInt(0) ? 'Μετά την πληρωμή θα απομείνουν '+euros(left)+'.'
      : left<BigInt(0) ? 'Το επιπλέον ποσό των '+euros(-left)+' θα πιστωθεί για επόμενη κατανομή.'
      : 'Με την πληρωμή θα εξοφληθεί το αίτημα.';
    return html('Επιβεβαίωση ποσού','<p>Ποσό πληρωμής <strong>'+euros(cents)+'</strong></p><p>'+notice+'</p>'+
      `<form action="${base}/card" method="post">
        <input type="hidden" name="amount" value="${escapeHtml(centsInput(String(cents)))}">
        <input type="hidden" name="submission" value="${randomBytes(16).toString('hex')}">
        <button type="submit">Επιβεβαίωση ποσού</button>
      </form>`+back,200,'same-origin');
  } catch (issue) {
    if (issue instanceof FinancialInputError || issue instanceof CityAccessError)
      return html('Ελέγξτε την πληρωμή','<p>'+escapeHtml(issue.message)+'</p>'+back,issue instanceof CityAccessError?issue.status:400);
    return html('Προσωρινή αδυναμία πληρωμής',back,503);
  }
}

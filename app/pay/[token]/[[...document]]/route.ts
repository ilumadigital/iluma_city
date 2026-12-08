import { type NextRequest } from 'next/server';
import { bankAccounts, bankMaxBytes, bankUploadEnabled, submitBankTransfer, validatedBankPdf } from '@/lib/city-bank-transfers';
import { cityStagingMailpitEnabled } from '@/lib/city-staging-preview';
import { FinancialInputError } from '@/lib/city-financial-fields';
import { getFinancialDocument, pdfResponse, persistDocumentPdf } from '@/lib/city-financial-documents';
import { escapeHtml, paymentPortalConfig, readPublicRequest, verifyPaymentLink } from '@/lib/city-payment-links';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {
  'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store',
  'Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive',
  'X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};

function html(title:string, contents:string, status=200) {
  return new Response(`<!doctype html><html lang="el"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} | ILUMA</title><style>
*{box-sizing:border-box}body{margin:0;background:#f2f4ef;color:#162721;font:16px/1.5 system-ui,sans-serif}
main{width:min(92%,660px);margin:clamp(28px,10vh,100px) auto;background:#fff;border:1px solid #dfe6df;border-radius:20px;padding:clamp(22px,6vw,48px)}
.header{font-weight:770;letter-spacing:.13em;color:#2d654f}h1{font-size:clamp(1.7rem,5vw,2.4rem);line-height:1.15;overflow-wrap:anywhere}
p{overflow-wrap:anywhere}
form{display:grid;gap:12px;margin:10px 0}label{display:grid;gap:4px}input,textarea,select{width:100%;padding:8px;
border:1px solid #cdd9d0;border-radius:6px;min-width:0;font:inherit}button{border:0;background:#214f3c;color:white;
border-radius:8px;padding:10px 14px;font:inherit;cursor:pointer}details{margin-top:16px;border-top:1px solid #e4e9e3;padding:10px 0}
summary{cursor:pointer;font-weight:650}code{overflow-wrap:anywhere}.description{white-space:pre-wrap}dl{margin:26px 0}dl div{display:flex;gap:12px;justify-content:space-between;border-top:1px solid #e4e9e3;padding:10px 0}
dd{margin:0;font-weight:650;text-align:right}.balance{font-size:1.15em}a{display:inline-block;background:#214f3c;color:white;border-radius:8px;padding:10px 14px;text-decoration:none}
</style><main><div class="header">ILUMA</div><h1>${escapeHtml(title)}</h1>${contents}</main></html>`,{status,headers});
}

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
      const accounts = balance>BigInt(0)&&bankUploadEnabled() ? await bankAccounts(db,org,s.currency) : [];
      const bank = accounts.map(account=>`<details><summary>${e(account.name)}</summary>
        <dl><div><dt>Δικαιούχος</dt><dd>${e(account.beneficiary)}</dd></div>
        <div><dt>IBAN</dt><dd><code>${e(account.iban)}</code></dd></div>
        ${account.bic?'<div><dt>BIC</dt><dd>'+e(account.bic)+'</dd></div>':''}
        <div><dt>Αιτιολογία κατάθεσης</dt><dd><code>${e(request.number)}</code></dd></div></dl>
        ${account.instructions?'<p class="description">'+e(account.instructions)+'</p>':''}
        <p>${staging?'Ανεβάστε ένα δοκιμαστικό PDF για να προσομοιώσετε την κατάθεση.':'Αφού ολοκληρώσετε την κατάθεση, ανεβάστε το καταθετήριο για έλεγχο.'}</p>
        <form action="/pay/${e(token)}/deposit" method="post" enctype="multipart/form-data">
          <input type="hidden" name="bank" value="${e(account.id)}">
          <label>Καταθετήριο PDF έως 4 MB<input type="file" name="pdf" accept="application/pdf" required></label>
          <label>Ποσό κατάθεσης <input type="text" name="amount" inputmode="decimal" maxlength="20"></label>
          <label>Ημερομηνία κατάθεσης<input type="date" name="date"></label>
          <label>Καταθέτης<input type="text" name="depositor" maxlength="160"></label>
          <label>Σημειώσεις<textarea name="notes" maxlength="1000"></textarea></label>
          <button type="submit">Υποβολή καταθετηρίου</button>
        </form></details>`).join('');
      return html(s.projectTitle||s.itemLabel,`
        ${staging?'<p><strong>Δοκιμαστικό περιβάλλον</strong> · Χρησιμοποιήστε εικονικό καταθετήριο.</p>':''}
        <p>${e(s.clientName)} · ${e(request.number)}</p>
        <p><strong>${e(s.itemLabel)}</strong></p>
        ${s.itemDescription?'<p class="description">'+e(s.itemDescription)+'</p>':''}
        ${s.dueOn?'<p>Λήξη '+e(s.dueOn.split('-').reverse().join('/'))+'</p>':''}
        <dl><div><dt>Αρχικό ποσό</dt><dd>${money(s.amountCents)}</dd></div>
        <div><dt>Εισπράχθηκε</dt><dd>${money(request.paidCents)}</dd></div>
        <div class="balance"><dt>Πληρωτέο υπόλοιπο</dt><dd>${money(String(balance))}</dd></div></dl>
        ${balance===BigInt(0)?'<p>Το αίτημα έχει εξοφληθεί.</p>':bank?'<h2>Τραπεζική μεταφορά</h2>'+bank:'<p>Για την εξόφληση, επικοινωνήστε με την ILUMA.</p>'}
        <a href="/pay/${e(token)}/pdf">Λήψη προτιμολογίου PDF</a>`);
    });
  } catch {
    return html('Προσωρινή αδυναμία ανάκτησης','<p>Δοκιμάστε ξανά σε λίγο.</p>',503);
  }
}

export async function POST(req:NextRequest,{params}:{params:Promise<{token:string;document?:string[]}>}) {
  const config = paymentPortalConfig();
  const {token,document} = await params;
  if (process.env.CITY_CRM_ENABLED!=='true'||!config||!bankUploadEnabled()||
      req.headers.get('host')!==config.origin.host||req.headers.get('origin')!==config.origin.origin||
      document?.length!==1||document[0]!=='deposit') return html('Ο σύνδεσμος δεν είναι διαθέσιμος','',404);
  const nonce = verifyPaymentLink(token,config);
  if (!nonce) return html('Ο σύνδεσμος δεν είναι διαθέσιμος','',404);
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
    return html(result.created?'Παραλάβαμε το καταθετήριο':'Υπάρχει ήδη καταχωρισμένο καταθετήριο',
      '<p>Η είσπραξη καταχωρίζεται όταν η ILUMA επιβεβαιώσει την κατάθεση.</p>'+back,result.created?201:200);
  } catch (issue) {
    if (issue instanceof FinancialInputError||issue instanceof CityAccessError)
      return html('Ελέγξτε την υποβολή','<p>'+e(issue.message)+'</p>'+back,issue instanceof CityAccessError?issue.status:400);
    return html('Προσωρινή αδυναμία υποβολής',back,503);
  }
}

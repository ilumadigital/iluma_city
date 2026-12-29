import {legalName} from './city-identity';
import 'server-only';
import { financialLogo } from './city-financial-logo';
import { randomBytes } from 'node:crypto';
import { centsInput, financialAmount, FinancialInputError } from './city-financial-fields';
import { nexiSandboxAmountLimitCents } from './city-nexi-sandbox';
import { escapeHtml, type PaymentRequestView } from './city-payment-links';

const headers = {
  'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store',
  'Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive',
  'X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};

export function paymentHtml(title:string, contents:string, status=200,
  referrerPolicy: 'no-referrer'|'same-origin' = 'no-referrer', interaction:boolean|'deposit-date'=false, label='Ασφαλής πληρωμή') {
  const nonce = interaction ? randomBytes(18).toString('base64') : '';
  const csp = headers['Content-Security-Policy'] + (interaction ? "; script-src 'nonce-"+nonce+"'" : '');
  const script = interaction === 'deposit-date' ? `<script nonce="${nonce}">
const field = document.getElementById('deposit-date');
const calendar = document.getElementById('deposit-calendar');
const openCalendar = document.getElementById('deposit-picker');
field.addEventListener('input', function(event) {
  const text = field.value;
  if (field.selectionStart !== text.length || event.inputType?.startsWith('delete')) return;
  if (/^[0-9]{3,8}$/.test(text) || /^[0-9]{2}\\/[0-9]{3,6}$/.test(text)) {
    const digits = text.replace('/', '');
    field.value = digits.slice(0,2) + '/' + digits.slice(2,4) + (digits.length > 4 ? '/' + digits.slice(4) : '');
  }
});
if (calendar.showPicker) {
  openCalendar.hidden = false;
  openCalendar.addEventListener('click', function() {
    calendar.value = field.value.split('/').reverse().join('-');
    calendar.showPicker();
  });
  calendar.addEventListener('change', function() {
    field.value = calendar.value.split('-').reverse().join('/');
  });
}
</script>` : interaction ? `<script nonce="${nonce}">
document.addEventListener('click',async function(event){
  const button=event.target.closest('button[data-copy]');
  if(!button)return;
  const field=document.getElementById(button.dataset.copy);
  const status=document.getElementById('copy-status');
  if(!field||!status)return;
  try {
    await navigator.clipboard.writeText(field.value);
    status.textContent='Αντιγράφηκε.';
  } catch {
    field.focus();field.select();
    status.textContent='Επιλέχθηκε το κείμενο. Χρησιμοποιήστε την αντιγραφή της συσκευής σας.';
  }
});
</script>` : '';
  return new Response(`<!doctype html><html lang="el"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="${referrerPolicy}">
<title>${escapeHtml(title)} | ILUMA</title><style>
*{box-sizing:border-box}body{margin:0;background:#f6f6f6;color:#171717;font:16px/1.55 system-ui,sans-serif}
main{width:min(calc(100% - 32px),640px);margin:clamp(16px,6vh,64px) auto;background:#fff;border:1px solid #e3e3e3;border-radius:20px;padding:clamp(20px,5vw,40px)}
.header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding-bottom:18px;border-bottom:1px solid #e8e8e8}.brand{font-weight:850;font-size:26px;letter-spacing:-.07em}.secure{font-size:.72rem;letter-spacing:.07em;color:#555;text-align:right}
h1{font-size:clamp(1.65rem,5vw,2.25rem);line-height:1.15;overflow-wrap:anywhere;margin:26px 0 16px;letter-spacing:-.035em}h2{font-size:1.15rem;margin:26px 0 12px}p{overflow-wrap:anywhere;margin:12px 0}
form{display:grid;gap:16px;margin:16px 0}label{display:grid;gap:6px;font-weight:600;font-size:.92rem}input,textarea,select{width:100%;padding:12px;border:1px solid #c9c9c9;border-radius:8px;min-width:0;font:inherit;color:inherit;background:#fff}input[type=file]{font-size:.85rem}input[readonly]{background:#fafafa}
button,a{font:inherit;cursor:pointer}button,.primary,a:not(.secondary):not(.method){display:inline-block;background:#171717;color:#fff;border:1px solid #171717;border-radius:9px;padding:12px 16px;text-decoration:none;text-align:center;font-weight:650}button:focus-visible,a:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid #4671bf;outline-offset:3px}button:hover,.primary:hover{background:#393939}form>button,.primary{width:100%}
details{margin-top:16px;border-top:1px solid #e4e4e4;padding:10px 0}summary{cursor:pointer;font-weight:650}code{overflow-wrap:anywhere}.description{white-space:pre-wrap}.muted,.step{color:#555;font-size:.88rem}.step{font-weight:650;letter-spacing:.02em}.secondary{display:inline-block;color:#333;text-underline-offset:3px;padding:10px 0}
dl{margin:20px 0}dl div{display:flex;gap:12px;justify-content:space-between;border-top:1px solid #e4e4e4;padding:10px 0}dd{margin:0;font-weight:650;text-align:right;overflow-wrap:anywhere;min-width:0}.balance{font-size:1.15em}
.amount-panel{padding:20px;background:#f5f5f5;border-radius:12px;margin:20px 0}.amount-panel dl{margin:16px 0 0}.amount-large{display:block;font-size:clamp(2rem,7vw,2.8rem);font-weight:750;letter-spacing:-.05em;overflow-wrap:anywhere}
.method{display:flex;align-items:center;justify-content:space-between;gap:14px;border:1px solid #ddd;border-radius:12px;padding:16px;color:#171717;text-decoration:none;margin:10px 0}.method:hover{border-color:#171717;background:#fafafa}.method strong,.method small{display:block}.method small{color:#555;font-size:.85rem;font-weight:400}.unavailable{background:#fafafa}.notice{border:1px solid #dedede;border-radius:12px;padding:16px;background:#fafafa;margin:18px 0}.notice p{margin:6px 0}
#deposit-picker[hidden]{display:none}
#deposit-calendar{position:absolute;opacity:0;pointer-events:none;width:1px;height:1px;padding:0}
.copy-row{display:flex;gap:8px;align-items:center}.copy-row input{flex:1}.copy-row button{padding:10px;font-size:.82rem;background:#fff;color:#171717;white-space:nowrap}.copy-row button:hover{background:#eee}.bank-details{display:grid;gap:12px;margin:20px 0}.footer{border-top:1px solid #e8e8e8;margin-top:30px;padding-top:16px;color:#555;text-align:center;font-size:.78rem}
@media(max-width:390px){main{width:calc(100% - 20px);padding:16px}.copy-row button{padding:8px}.method{padding:12px}}

body{background:#f5f7fb;color:#1b2233;font-size:15px}
main{width:min(calc(100% - 24px),530px);border:1px solid #e6eaf0;box-shadow:0 12px 46px #2c436510;border-radius:24px;padding:clamp(20px,5vw,34px)}
h1{font-size:clamp(24px,5vw,29px);font-weight:680}
.amount-panel{background:#f1f5ff;border-radius:18px}.amount-large{font-size:clamp(27px,7vw,36px)}
.secondary,.method strong{color:#3454ca}.method{border-color:#dbe3f4;border-radius:15px}.method:hover{border-color:#395ad7;background:#f6f8ff}
button,.primary,a:not(.secondary):not(.method){background:#395ad7;border-color:#395ad7;border-radius:13px}
button:hover,.primary:hover{background:#2c46ae}
input,select,textarea{border-radius:12px;border-color:#ccd5e5;font-size:16px}
.notice{background:#eff7f5;border:0;border-radius:15px;color:#195744}.header,.footer,dl div{border-color:#e6eaf0}.footer,.secure,.muted,.step{color:#58657a}.footer{overflow-wrap:anywhere}
.offer-details{overflow-wrap:anywhere}
.offer-details dt{min-width:0}
.offer-details dd{flex-shrink:0;max-width:48%}
.offer-details .offer-confirm{display:grid;grid-template-columns:22px minmax(0,1fr);align-items:start;gap:10px;line-height:1.55;cursor:pointer}
.offer-confirm input[type=checkbox]{width:22px;height:22px;padding:0;margin:0;accent-color:#395ad7}
</style></head><body><main><div class="header"><img width="90" height="38" alt="ILUMA Digital Agency" src="data:image/png;base64,${financialLogo.toString('base64')}"><span class="secure">${escapeHtml(label)}</span></div><h1>${escapeHtml(title)}</h1>${contents}<footer class="footer">ILUMA Digital Agency · info@iluma.gr<br>Οικονομικές διευκρινίσεις · accounting@iluma.gr</footer></main>${script}</body></html>`,{status,headers:{...headers,'Content-Security-Policy':csp,'Referrer-Policy':referrerPolicy}});
}

export function cardAmountPreview(request: PaymentRequestView, submitted?: FormData, canStartSandbox=false, canSendSandboxReceipt=false) {
  const snapshot = request.snapshot;
  const balance = BigInt(snapshot.amountCents) - BigInt(request.paidCents);
  const e = escapeHtml;
  const money = (amount: bigint) => e(new Intl.NumberFormat('el-GR', {
    style: 'currency', currency: snapshot.currency
  }).format(Number(amount) / 100));
  const title = 'Πληρωμή με κάρτα';
  const details = `
    <p>${canStartSandbox ? 'Δοκιμή ποσού με δυνατότητα συνέχειας στο Nexi Sandbox.' : 'Προεπισκόπηση πληρωτέου ποσού. Η προεπισκόπηση δεν χρεώνει κάρτα.'}</p>
    <p>${e(legalName(snapshot.clientName))} · ${e(request.number)}</p>
    <p><strong>${e(snapshot.projectTitle || snapshot.itemLabel)}</strong></p>
    <p>${e(snapshot.itemLabel)}</p>`;
  if (balance <= BigInt(0)) {
    return paymentHtml(title, details + '<p>Το αίτημα έχει εξοφληθεί.</p>', submitted ? 409 : 200,'same-origin');
  }

  const amountInput = centsInput(String(balance));
  let outcome = '';
  let status = 200;
  let checkout = '';
  if (submitted) {
    const value = submitted.get('amount');
    try {
      const amount = financialAmount(value, 'Ποσό προς πληρωμή');
      if (amount!==balance || submitted.getAll('amount').length!==1)
        throw new FinancialInputError('Το ποσό πρέπει να ισούται με το τρέχον πληρωτέο υπόλοιπο.');
      if (canStartSandbox && amount<=BigInt(nexiSandboxAmountLimitCents)) {
        checkout = `<form method="post">
          <input type="hidden" name="amount" value="${centsInput(String(amount))}">
          <button type="submit" name="action" value="sandbox-checkout">Δημιουργία δοκιμαστικού checkout ${money(amount)}</button>
          ${canSendSandboxReceipt ? '<button type="submit" name="action" value="sandbox-receipt">Έλεγχος είσπραξης και αποστολή δοκιμαστικής απόδειξης</button>' : ''}
        </form>`;
      } else if (canStartSandbox) {
        checkout = '<p>Το ανώτατο ποσό της δοκιμής είναι '+money(BigInt(nexiSandboxAmountLimitCents))+'.</p>';
      }
      outcome = '<p>Το ποσό καλύπτει ολόκληρο το υπόλοιπο.</p>';
    } catch (issue) {
      if (!(issue instanceof FinancialInputError)) throw issue;
      outcome = '<p role="alert">' + e(issue.message) + '</p>';
      status = 422;
    }
  }

  // Native same-origin form submissions must retain their Origin header.
  return paymentHtml(title, `${details}
    <dl><div class="balance"><dt>Ανεξόφλητο υπόλοιπο</dt><dd>${money(balance)}</dd></div></dl>
    <form method="post">
      <input type="hidden" name="amount" value="${e(amountInput)}">
      <button type="submit">Έλεγχος ποσού</button>
    </form>
    ${outcome}${checkout}`, status,'same-origin');
}

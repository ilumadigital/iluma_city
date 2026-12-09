import 'server-only';
import { centsInput, financialAmount, FinancialInputError } from './city-financial-fields';
import { nexiSandboxAmountLimitCents } from './city-nexi-sandbox';
import { escapeHtml, type PaymentRequestView } from './city-payment-links';

const headers = {
  'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store',
  'Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive',
  'X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};

export function paymentHtml(title:string, contents:string, status=200,
  referrerPolicy: 'no-referrer'|'same-origin' = 'no-referrer') {
  return new Response(`<!doctype html><html lang="el"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="${referrerPolicy}">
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
</style><main><div class="header">ILUMA</div><h1>${escapeHtml(title)}</h1>${contents}</main></html>`,{status,headers:{...headers,'Referrer-Policy':referrerPolicy}});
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
    <p>${canStartSandbox ? 'Δοκιμή ποσού με δυνατότητα συνέχειας στο Nexi Sandbox.' : 'Δοκιμή επιλογής ποσού. Η προεπισκόπηση δεν χρεώνει κάρτα.'}</p>
    <p>${e(snapshot.clientName)} · ${e(request.number)}</p>
    <p><strong>${e(snapshot.projectTitle || snapshot.itemLabel)}</strong></p>
    <p>${e(snapshot.itemLabel)}</p>`;
  if (balance <= BigInt(0)) {
    return paymentHtml(title, details + '<p>Το αίτημα έχει εξοφληθεί.</p>', submitted ? 409 : 200,'same-origin');
  }

  let amountInput = centsInput(String(balance));
  let outcome = '';
  let status = 200;
  let checkout = '';
  if (submitted) {
    const value = submitted.get('amount');
    amountInput = typeof value === 'string' ? value.slice(0, 20) : '';
    try {
      const amount = financialAmount(value, 'Ποσό προς πληρωμή');
      if (canStartSandbox && amount<=BigInt(nexiSandboxAmountLimitCents)) {
        checkout = `<form method="post">
          <input type="hidden" name="amount" value="${centsInput(String(amount))}">
          <button type="submit" name="action" value="sandbox-checkout">Δημιουργία δοκιμαστικού checkout ${money(amount)}</button>
          ${canSendSandboxReceipt ? '<button type="submit" name="action" value="sandbox-receipt">Έλεγχος είσπραξης και αποστολή δοκιμαστικής απόδειξης</button>' : ''}
        </form>`;
      } else if (canStartSandbox) {
        checkout = '<p>Το ανώτατο ποσό της δοκιμής είναι '+money(BigInt(nexiSandboxAmountLimitCents))+'.</p>';
      }
      if (amount < balance) {
        outcome = `<p>Μετά από αυτή την πληρωμή θα απομένουν <strong>${money(balance - amount)}</strong>.</p>`;
      } else if (amount > balance) {
        outcome = `<p>Το ποσό υπερβαίνει το υπόλοιπο. Θα πιστωθούν <strong>${money(amount - balance)}</strong> για επόμενη κατανομή.</p>`;
      } else {
        outcome = '<p>Το ποσό καλύπτει ολόκληρο το υπόλοιπο.</p>';
      }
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
      <label>Ποσό προς πληρωμή (${e(snapshot.currency)})
        <input name="amount" inputmode="decimal" maxlength="20" required value="${e(amountInput)}">
      </label>
      <button type="submit">Έλεγχος ποσού</button>
    </form>
    ${outcome}${checkout}`, status,'same-origin');
}

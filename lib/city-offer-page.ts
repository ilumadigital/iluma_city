import { choices, rich, type Term } from './city-offer-options.ts';
export type OfferView = {
  client: string;
  title: string;
  description: string;
  expires_on: string;
  items: { label: string; cents: string }[];
  amount_cents: string;
  vat_cents: string;
  content: { rate: string; intro: string; sections: Term[] } | null;
};
const money = (value: string) =>
  new Intl.NumberFormat('el-GR', { style: 'currency', currency: 'EUR' }).format(Number(value) / 100);
const style = `<style>
*{box-sizing:border-box}
body{margin:0;background:#fff;color:#161719;font:16px/1.55 system-ui,sans-serif}
body main{width:100%;max-width:none;padding:0 clamp(18px,5vw,100px) 36px;margin:0;border:none;box-shadow:none;border-radius:0;overflow-wrap:anywhere}
main .header{padding:24px 0;margin:0 0 42px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #e6e9ed}
main h1{font-size:clamp(34px,4.6vw,72px);line-height:1.04;letter-spacing:-.05em;max-width:23ch;margin:0 0 18px;font-weight:720}
main .offer-details{display:block;overflow-wrap:anywhere;margin:0}
.offer-details .meta{display:flex;gap:8px 26px;flex-wrap:wrap;color:#575e69;margin:0 0 36px}
.offer-grid{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(355px,1fr);align-items:start;gap:clamp(36px,6vw,112px)}
.offer-grid h2{font-size:24px;letter-spacing:-.03em;margin:28px 0 14px}
.offer-grid p{margin:0 0 18px;color:#414852;max-width:72ch;white-space:normal}
.offer-grid .intro{font-size:21px;line-height:1.48;color:#17191c}
.offer-grid .term{padding:22px 0;border-top:1px solid #e4e6ea}.term h3{margin:0 0 8px;font-size:18px}
.offer-grid dl{margin:0 0 32px}.offer-grid dl div{display:flex;gap:14px;justify-content:space-between;padding:15px 0;border-top:1px solid #e5e7eb}
.offer-grid dd{margin:0;text-align:right;font-weight:600;max-width:48%}.offer-grid dt{min-width:0}
.offer-grid aside{background:#f4f5f7;border-radius:26px;padding:clamp(20px,2.4vw,36px);display:grid;gap:16px;min-width:0}
.offer-grid aside h2{font-size:17px;margin:8px 0 0}
.offer-grid .total{font-weight:730;font-size:clamp(30px,3.3vw,54px);line-height:1.05;letter-spacing:-.05em;font-variant-numeric:tabular-nums}
.offer-grid label{font-size:14px;font-weight:550;display:grid;gap:8px;cursor:pointer}
.offer-grid label.offer-confirm{display:grid;grid-template-columns:22px minmax(0,1fr);gap:12px;align-items:start}
.offer-grid label.plan{background:#fff;border-radius:16px;padding:16px;border:2px solid transparent}
.offer-grid label.plan:has(:checked){border-color:#17191c}
.offer-grid small{font-weight:450;font-size:14px;color:#575e69;display:block;margin-top:3px}
.offer-grid input,.offer-grid textarea{width:100%;min-width:0;max-width:100%;border:1px solid #d5d9de;border-radius:12px;background:white;padding:13px;font:inherit;font-size:16px}
.offer-grid input:is([type=checkbox],[type=radio]){width:22px;height:22px;margin:0;padding:0;accent-color:#17191c}
.offer-grid button{width:100%;border:0;border-radius:50px;background:#141518;color:#fff;padding:16px;font:inherit;font-weight:650;cursor:pointer}
.offer-grid button:hover{background:#35383d}.offer-grid button.secondary{background:transparent;color:#565c65;padding:8px}
.offer-grid .total-row{font-weight:700;font-size:20px}.offer-grid .fine{font-size:13px;margin:0}
@media(max-width:850px){.offer-grid{grid-template-columns:minmax(0,1fr);gap:16px}main .header{margin-bottom:26px}.offer-details .meta{margin-bottom:22px}.offer-grid .intro{font-size:18px}.offer-grid aside{border-radius:20px}}
</style>`;
export function offerPage(o: OfferView, revision?: number) {
  const total = BigInt(o.amount_cents);
  const content = o.content;
  const sections =
    content?.sections
      .map(
        (t, i) => `<section class="term"><h3>${rich(t.title)}</h3><p>${rich(t.body)}</p>
 <label class="offer-confirm"><input type="checkbox" name="term${i}" value="yes" ${t.required ? 'required' : ''}><span>Αποδέχομαι · ${rich(t.title)} ${t.required ? '(υποχρεωτικό)' : '(προαιρετικό)'}</span></label></section>`,
      )
      .join('') || '';
  const plans = content
    ? choices(total)
        .map(
          (p) =>
            `<label class="offer-confirm plan"><input type="radio" name="count" value="${p.length}" ${p.length === 1 ? 'checked' : ''}><span>${p.length === 1 ? 'Εφάπαξ εξόφληση' : p.length + ' δόσεις · ' + p.map((i) => i.value + '%').join(' / ')}<small>${p.map((i) => money(i.amountCents)).join(' + ')}</small></span></label>`,
        )
        .join('')
    : '';
  return (
    style +
    `<form class="offer-details" method="post">
 <div class="meta"><span>Για ${rich(o.client)}</span><span>Ισχύει έως ${rich(o.expires_on.split('-').reverse().join('/'))}</span>${revision ? '<span>Έκδοση ' + revision + '</span>' : ''}</div>
 <div class="offer-grid"><div>
 ${content?.intro ? '<p class="intro">' + rich(content.intro) + '</p>' : ''}
 ${o.description ? '<p>' + rich(o.description) + '</p>' : ''}
 <h2>Υπηρεσίες</h2><dl>${o.items.map((i) => '<div><dt>' + rich(i.label) + '</dt><dd>' + money(i.cents) + '</dd></div>').join('')}
 <div><dt>Καθαρή αξία</dt><dd>${money(String(total - BigInt(o.vat_cents)))}</dd></div>
 <div><dt>ΦΠΑ ${content ? rich(content.rate) + '%' : ''}</dt><dd>${money(o.vat_cents)}</dd></div>
 <div class="total-row"><dt>Σύνολο</dt><dd>${money(o.amount_cents)}</dd></div></dl>
 ${sections ? '<h2>Όροι συνεργασίας</h2>' + sections : ''}</div>
 <aside><small>Συνολικό ποσό με ΦΠΑ</small><div class="total">${money(o.amount_cents)}</div>
 ${plans ? '<h2>Πώς θέλετε να πληρώσετε;</h2>' + plans : ''}
 ${content && total > 300000 ? '<label>Ειδικός διακανονισμός (προαιρετικό)<textarea name="request" rows="3" maxlength="600" placeholder="Γράψτε την πρότασή σας"></textarea></label><p class="fine">Εφόσον ζητήσετε διακανονισμό, η πρώτη πληρωμή περιμένει απόφαση της ILUMA. Σε απόρριψη ισχύει η παραπάνω επιλογή.</p>' : ''}
 <label>Ονοματεπώνυμο<input required maxlength="120" name="name" autocomplete="name"></label>
 <label class="offer-confirm"><input type="checkbox" required name="confirm" value="yes"><span>Έχω διαβάσει την προσφορά και μπορώ να απαντήσω για λογαριασμό του πελάτη.</span></label>
 <p class="fine">Η αποδοχή οριστικοποιεί τη συμφωνία και ενεργοποιεί την πρώτη απαίτηση πληρωμής, εκτός αν εκκρεμεί διακανονισμός. Δεν γίνεται αυτόματη χρέωση.</p>
 <button name="decision" value="accepted">Αποδοχή προσφοράς</button>
 <button formnovalidate class="secondary" name="decision" value="rejected">Απόρριψη προσφοράς</button></aside></div></form>`
  );
}
export function offerPreview(o: OfferView) {
  return (
    '<!doctype html><html lang="el"><meta charset="utf-8"><body><main><div class="header"><img src="/iluma-agency.png" width="114" height="48" alt="ILUMA Digital Agency"> Προεπισκόπηση</div><h1>' +
    rich(o.title) +
    '</h1>' +
    offerPage(o).replaceAll('<button ', '<button disabled ') +
    '</main></body></html>'
  );
}

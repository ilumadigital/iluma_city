// Shared by the browser preview and server delivery. No secrets or server imports.
function escapeHtml(text:string){
 return text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");
}

const template = `<!doctype html>
<html lang="el">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="supported-color-schemes" content="light dark">
  <title>{{subject}}</title>
  <style>
    :root { color-scheme: light dark; supported-color-schemes: light dark; }
    body, table, td, a { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
    table { border-spacing: 0; mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
    a { color: inherit; }
    @media only screen and (max-width: 600px) {
      .content { padding-left: 24px !important; padding-right: 24px !important; }
      .headline { font-size: 30px !important; }
    }
    @media (prefers-color-scheme: dark) {
      .surface { background-color: #171717 !important; }
      .mark-day {display:none !important;}
      .mark-night {display:block !important;max-height:60px !important;}
      .ink { color: #F7F7F7 !important; }
      .muted { color: #B5B5B5 !important; }
      .rule { border-color: #3B3B3B !important; }
      .cta { background-color: #D4FF00 !important; color: #111111 !important; }
    }
  </style>
</head>
<body class="surface" style="margin:0;padding:0;background:#ffffff;color:#171717;font-family:Arial,Helvetica,sans-serif;">
  <div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;">{{preheader}}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="surface" bgcolor="#ffffff" style="background:#ffffff;">
    <tr><td align="center">
      <!--[if mso]><table role="presentation" width="600" align="center"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;">
        <tr><td class="content" style="padding:32px 32px 38px;">
          <table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:separate;">
            <tr><td class="surface" bgcolor="#ffffff" style="background-color:#ffffff;border-radius:4px;">
              <!--[if !mso]><!--><img class="mark-night" src="https://city.iluma.gr/iluma-city-blk.png" alt="ILUMA CITY" width="150" style="display:none;max-height:0;width:150px;height:auto;border:0;"><!--<![endif]-->
              <img class="mark-day" src="https://city.iluma.gr/iluma-city-wh.png" alt="ILUMA CITY" width="150" style="display:block;width:150px;max-width:100%;height:auto;border:0;outline:none;color:#171717;font-size:15px;">
            </td></tr>
          </table>
        </td></tr>
        <tr><td class="content" style="padding:0 32px 20px;">
          <h1 class="headline ink" style="margin:0;font-size:34px;line-height:1.15;font-weight:700;letter-spacing:-1px;color:#171717;">{{headline}}</h1>
        </td></tr>
        <tr><td class="content ink" style="padding:0 32px 24px;font-size:16px;line-height:1.55;color:#171717;">
          <p style="margin:0 0 12px;">{{greeting}}</p>
          <p style="margin:0;">{{message}}</p>{{sections}}
        </td></tr>
        <!-- details:start -->
        <tr><td class="content" style="padding:0 32px 24px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr><td colspan="2" class="muted rule" style="padding:16px 0 5px;border-top:1px solid #E8E8E8;color:#686868;font-size:13px;line-height:20px;">{{amount_label}}</td></tr>
            <tr><td colspan="2" class="ink" style="padding:0 0 20px;font-size:32px;line-height:38px;letter-spacing:-0.8px;font-weight:700;color:#171717;">{{amount}}</td></tr>
            <tr><td class="muted" valign="top" style="padding:6px 12px 6px 0;color:#686868;font-size:14px;line-height:21px;">Έργο</td><td class="ink" align="right" style="padding:6px 0;font-size:14px;line-height:21px;color:#171717;">{{project}}</td></tr>
            <tr><td class="muted" valign="top" style="padding:6px 12px 6px 0;color:#686868;font-size:14px;line-height:21px;">{{detail_label}}</td><td class="ink" align="right" style="padding:6px 0;font-size:14px;line-height:21px;color:#171717;">{{detail_value}}</td></tr>
            <tr><td class="muted rule" valign="top" style="padding:6px 12px 16px 0;border-bottom:1px solid #E8E8E8;color:#686868;font-size:14px;line-height:21px;">{{date_label}}</td><td class="ink rule" align="right" style="padding:6px 0 16px;border-bottom:1px solid #E8E8E8;font-size:14px;line-height:21px;color:#171717;">{{date_value}}</td></tr>
          </table>
        </td></tr>
        <!-- details:end -->
        <!-- action:start -->
        <tr><td class="content" style="padding:0 32px 26px;">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr><td class="cta" bgcolor="#D4FF00" style="background:#D4FF00;border-radius:32px;mso-padding-alt:14px 23px;"><a class="cta" href="{{action_url}}" style="display:inline-block;padding:14px 23px;border-radius:32px;background:#D4FF00;color:#111111;font-size:15px;font-weight:700;line-height:20px;text-decoration:none;mso-padding-alt:0;">{{action_label}}</a></td></tr></table>
        </td></tr>
        <!-- action:end -->
        <tr><td class="content ink" style="padding:0 32px 34px;font-size:16px;line-height:1.55;color:#171717;">
          <p style="margin:0 0 18px;">{{closing_note}}</p>
          <p style="margin:0;">— Η ομάδα της ILUMA</p>
        </td></tr>
        <tr><td class="content" style="padding:0 32px 40px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="muted rule" style="border-top:1px solid #E8E8E8;padding:22px 0 0;font-size:12px;line-height:1.65;color:#686868;">
            <p style="margin:0 0 9px;"><strong>{{issuer_name}}</strong> &nbsp;·&nbsp; <a href="https://iluma.gr" style="text-decoration:underline;color:inherit;">iluma.gr</a></p>
            <p style="margin:0 0 9px;">Για οποιαδήποτε απορία, επικοινωνήστε μαζί μας στο <a href="mailto:{{issuer_contact}}" style="text-decoration:underline;color:inherit;">{{issuer_contact}}</a>.</p>
            <p style="margin:0;">Η ενημέρωση αποστέλλεται αυτόματα και αφορά τη συνεργασία σας με την ILUMA.</p>
          </td></tr></table>
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`;


type EmailFields = {
  sections?:Array<{heading:string;body:string}>;
  subject:string; preheader:string; headline:string; greeting:string; message:string;
  amount_label?:string; amount?:string; project?:string; detail_label?:string; detail_value?:string;
  date_label?:string; date_value?:string; action_url?:string; action_label?:string; closing_note:string;
  issuer_name?:string; issuer_contact?:string;
};

export function renderBrandedFinancialEmail(fields:EmailFields) {
  const values={issuer_name:'ILUMA DIGITAL O.E.',issuer_contact:'accounting@iluma.gr',...fields};
  const sections=(fields.sections??[]).map(row=>'<p style="margin:18px 0 4px"><strong>'+escapeHtml(row.heading)+'</strong></p><p style="margin:0">'+format(row.body)+'</p>').join('');
  function format(s:string){return escapeHtml(s).replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>').replaceAll('\n','<br>')}
  return template
    .replace(/<!-- details:start -->[\s\S]*?<!-- details:end -->/, section=>fields.amount ? section : '')
    .replace(/<!-- action:start -->[\s\S]*?<!-- action:end -->/, section=>fields.action_url ? section : '')
    .replace(/{{([a-z_]+)}}/g, (_match,key:keyof EmailFields)=>{
      if(key==='sections')return sections;
      if(key==='message')return format(fields.message);
      if(key==='greeting'&&!fields.greeting)return '';
      return Object.hasOwn(values,key)&&typeof values[key]==='string'?escapeHtml(values[key] as string):'';
    });
}

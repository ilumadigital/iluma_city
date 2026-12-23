export const gsmLimit = 160;
const unicodeLimit = 70;
export const smsBodyLimit = 800; // validation of the whole message, not a segment limit
export function encoding(text: string) {
  const extended = '\f€^{}\\[]~|';
  const alphabet =
    '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
  const unicode = [...text].some((c) => !alphabet.includes(c) && !extended.includes(c));
  const widths = [...text].map((c) => (unicode ? c.length : extended.includes(c) ? 2 : 1));
  const length = widths.reduce<number>((s, n) => s + n, 0);
  let parts = length ? 1 : 0,
    used = 0;
  const limit = unicode ? unicodeLimit : gsmLimit;
  if (length > limit)
    for (const n of widths) {
      if (used + n > (unicode ? 67 : 153)) {
        parts++;
        used = 0;
      }
      used += n;
    }
  return { coding: unicode ? '1' : '0', parts, length, limit };
}
export function smsMeter(text: string, showParts = true) {
  const { coding, length, limit, parts } = encoding(text);
  const alphabet = coding === '0' ? 'GSM-7' : 'Unicode';
  return alphabet + ' · ' + length + ' / ' + limit + ' για 1 SMS' +
    (showParts && parts > 1 ? ' · ' + parts + ' SMS συνολικά' : '');
}

export function mobile(raw: string) {
  const value = raw.trim().replace(/[ ().-]/g, '');
  if (/^69\d{8}$/.test(value)) return '30' + value;
  const n = value.replace(/^(\+|00)/, '');
  return /^[1-9]\d{7,14}$/.test(n) &&
    (!n.startsWith('30') || /^3069\d{8}$/.test(n)) &&
    (/^(\+|00)/.test(raw.trim()) || n.startsWith('30'))
    ? n
    : null;
}
export const smsSender = 'ILUMA';

const greekLetters = new Map(Array.from('ΑΒΕΖΗΙΚΜΝΟΡΤΥΧ', (c, i) => [c, 'ABEZHIKMNOPTYX'[i]] as const));
export function compactGreek(text: string) {
  // Preserve case-sensitive links, including Greek paths and campaign values.
  return text.normalize('NFC').replace(/(?:https?:\/\/|(?:www\.)?iluma\.gr\/)[^\s<>"']+|[Α-ωΆΈΉΊΌΎΏάέήίόύώϊϋΐΰ]+|[\u00a0\u202f«»“”‘’–—]/giu, (word) => {
    if (word.includes('/')) return word;
    if (/^[\u00a0\u202f]$/.test(word)) return ' ';
    if (/^[«»“”]$/.test(word)) return '"';
    if (/^[‘’]$/.test(word)) return "'";
    if (/^[–—]$/.test(word)) return '-';
    return Array.from(word.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase(),
      (c) => greekLetters.get(c) ?? c).join('');
  });
}

export type SmsFields = {
  name: string; company: string; phone: string; title: string; amount: string; due: string; installment: string;
};
export const smsTokens = {
  name:'name', company:'company', phone:'phone', όνομα:'name', εταιρεία:'company', πελάτης:'name',
  τηλέφωνο:'phone', τίτλος:'title', ποσό:'amount', λήξη:'due', δόση:'installment',
  title:'title', amount:'amount', due:'due', installment:'installment',
} as const;

// Both the preview and the server count the exact final payload, including the link.
export function smsMessage(body: string, short: string, original: string, includeLink = true, fields?: SmsFields, caps=false) {
  let issue = '';
  const expanded=body.replace(/\{([^{}]*)\}/gu, (token, key: string) => {
    const name=key.toLowerCase();
    if(name==='link')return '{link}';
    const value=Object.hasOwn(smsTokens,name) ? fields?.[smsTokens[name as keyof typeof smsTokens]] : null;
    if(!value)issue='Έλεγξε τη μεταβλητή '+token+' ή συμπλήρωσε τα στοιχεία της καρτέλας.';
    return value || token;
  });
  let message = expanded.normalize('NFC').replace(/\r\n?/g, '\n').trim();
  const smsLink = short.replace(/^https:\/\/([^/]+\/(?:offer|p)\/)/, '$1');
  for (const token of ['{link}', original, short, smsLink]) if (token) message = message.replaceAll(token, '');
  message = caps ? compactGreek(message.trim()) : message.trim();
  const invalid = /(?:https?:\/\/|www\.|\b[a-z0-9.-]+\.[a-z]{2,}\b)/i.test(message);
  const suffix = includeLink && short ? (message ? '\n' : '') + smsLink : '';
  const text = message + suffix;
  const info = encoding(text);
  const simpler = info.parts > 1 && info.coding === '1' ? compactGreek(message) : message;
  const alternative = encoding(simpler + suffix);
  const problem = issue || (/[{}]/.test(message)?'Έλεγξε τις αγκύλες των μεταβλητών.':
    text.length > smsBodyLimit
      ? 'Το πλήρες μήνυμα ξεπερνά το όριο των ' + smsBodyLimit + ' χαρακτήρων.'
      : invalid
        ? 'Χρησιμοποίησε μόνο τον σύνδεσμο αυτής της εγγραφής.'
        : !message
          ? 'Γράψε ένα μήνυμα.'
          : includeLink && !short
            ? 'Δεν βρέθηκε ενεργός σύνδεσμος.'
            : '');
  return {
    text,
    problem,
    ...info,
    suggestion: alternative.parts < info.parts ? { body: simpler, parts: alternative.parts } : null,
  };
}

const errors: Record<string, string> = {
  'insufficient balance': 'Ανεπαρκές υπόλοιπο',
  'to is invalid': 'Άκυρος ή αποκλεισμένος αριθμός',
  'from is invalid': 'Μη εγκεκριμένος αποστολέας ILUMA',
  'invalid ip access': 'Η Bulker δεν επιτρέπει την IP του server',
  'pid is invalid': 'Η Bulker απέρριψε το προφίλ του λογαριασμού',
  'no send sms authorization': 'Χωρίς δικαίωμα SMS',
  'auth_key is invalid': 'Έλεγξε το κλειδί Bulker',
  'invalid auth_key': 'Έλεγξε το κλειδί Bulker',
  'μη έγκυρο auth key': 'Η Bulker δεν αναγνώρισε το κλειδί σύνδεσης',
  'το auth key είναι κενό': 'Δεν έχει ρυθμιστεί το κλειδί Bulker',
  'text is invalid': 'Έλεγξε το κείμενο',
};
function rejection(ack: string) {
  const match = /^(?:ERROR|Σφάλμα):\s*(.+?)\.?$/iu.exec(ack.trim());
  const key = match?.[1].toLowerCase();
  return key && Object.hasOwn(errors, key) ? errors[key] : undefined;
}
export function parseBalance(body: string) {
  const value = /^OK;(\d+(?:\.\d+)?)$/.exec(body.trim())?.[1];
  if (value) return { balance: value, message: 'Υπόλοιπο Bulker · ' + value.replace('.', ',') };
  return {
    balance: null,
    message:
      rejection(body.trim().split(';')[0]) ||
      'Δεν επιβεβαιώθηκε το υπόλοιπο. Έλεγξε τη σύνδεση με τη Bulker.',
  };
}
export function parseBulker(body: string, id: string, dlr = false) {
  const [ack, key, value, ...rest] = body.trim().split(';');
  if (!/[\r\n]/.test(body.trim()) && key === id && ack === 'OK') {
    if (dlr && rest.length <= 1 && ['1', '2', '4'].includes(value))
      return {
        state: value === '1' ? 'Παραδόθηκε' : value === '2' ? 'Δεν παραδόθηκε' : 'Ενδιάμεση κατάσταση',
      };
    if (!dlr && !rest.length && /^\d+(\.\d+)?$/.test(value))
      return { state: 'Αποδοχή από πάροχο', charge: value };
  }
  const reason = rejection(ack);
  if (dlr && reason) return { state: 'Αβέβαιο αποτέλεσμα', lookupError: reason };
  return { state: !dlr && reason && (!key || key === id) ? 'Σφάλμα · ' + reason : 'Αβέβαιο αποτέλεσμα' };
}
export const endpoint = 'https://api.bulker.gr/http/';
export async function bulker(op: 'sms' | 'dlr' | 'balance', params: Record<string, string>) {
  // The account's HTTP Auth Key selects the default profile. Its displayed
  // profile ID is not a pid override. Send only fields needed by this operation.
  const body = new URLSearchParams({ auth_key: params.auth_key.trim() });
  if (op !== 'balance') body.set('id', params.id);
  if (op === 'sms') {
    body.set('from', smsSender);
    body.set('to', params.to);
    body.set('text', params.text);
    body.set('coding', params.coding);
  }
  try {
    const r = await fetch(endpoint + op + '.php' + (op === 'sms' ? '?use_blacklist=1' : ''), {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(9000),
      body,
    });
    return r.ok ? await r.text() : '';
  } catch {
    return '';
  }
}

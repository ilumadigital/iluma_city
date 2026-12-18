export function encoding(text: string) {
  const extended = '€^{}\\[]~|';
  const alphabet =
    '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
  const unicode = [...text].some((c) => !alphabet.includes(c) && !extended.includes(c));
  const widths = [...text].map((c) => (unicode ? c.length : extended.includes(c) ? 2 : 1));
  const length = widths.reduce<number>((s, n) => s + n, 0);
  let parts = length ? 1 : 0,
    used = 0;
  if (length > (unicode ? 70 : 160))
    for (const n of widths) {
      if (used + n > (unicode ? 67 : 153)) {
        parts++;
        used = 0;
      }
      used += n;
    }
  return { coding: unicode ? '1' : '0', parts, length };
}
export function mobile(raw: string) {
  const n = raw.replace(/[ ()-]/g, '').replace(/^(\+|00)/, '');
  return /^[1-9]\d{7,14}$/.test(n) &&
    (!n.startsWith('30') || /^3069\d{8}$/.test(n)) &&
    (/^(\+|00)/.test(raw.trim()) || n.startsWith('30'))
    ? n
    : null;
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
  const errors: Record<string, string> = {
    'insufficient balance.': 'Ανεπαρκές υπόλοιπο',
    'to is invalid.': 'Άκυρος ή αποκλεισμένος αριθμός',
    'from is invalid.': 'Μη εγκεκριμένος αποστολέας',
    'Invalid IP access.': 'Μη επιτρεπόμενη IP',
    'pid is invalid.': 'Άκυρο PID',
    'No send SMS authorization.': 'Χωρίς δικαίωμα SMS',
  };
  const reason = ack.startsWith('ERROR: ') ? errors[ack.slice(7)] : null;
  return { state: !dlr && reason && (!key || key === id) ? 'Σφάλμα · ' + reason : 'Αβέβαιο αποτέλεσμα' };
}
export const endpoint = 'https://api.bulker.gr/http/';
export async function bulker(op: 'sms' | 'dlr' | 'balance', params: Record<string, string>) {
  try {
    const r = await fetch(endpoint + op + '.php' + (op === 'sms' ? '?use_blacklist=1' : ''), {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(9000),
      body: new URLSearchParams(params),
    });
    return r.ok ? await r.text() : '';
  } catch {
    return '';
  }
}

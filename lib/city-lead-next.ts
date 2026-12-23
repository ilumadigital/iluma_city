import {contactHint} from './city-note-actions.ts';
import { athensDay } from './city-live-fields.ts';

export type LeadMeeting = {
  kind: 'meet' | 'visit';
  starts: number;
  ends: number | null;
  calendar: string | null;
  meet: string | null;
  location: string | null;
  unconfirmed?: boolean;
  stage?: string;
};
type Note = { text: string; at: string };
type Context = {
  status: 'to_call' | 'retry' | 'qualified' | 'lost' | 'booked';
  client_id?: string | null;
  created_at: string;
  call_started_at?: string | null;
  timer_started_at: string | null;
  notes: Note[];
  callback?:string|null;
  contact: { on: string; service: string; activated: boolean } | null;
};
export type NextAction = {
  label: string;
  action: 'call' | 'convert' | 'notes' | 'meet' | 'visit' | 'schedule' | 'calendar' | 'client' | 'none';
  detail?: string;
  vat?: string;
};

const normalize = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ς/g, 'σ');
const labelled =
  /(?<![a-zα-ω])(?:α\s*\.?\s*φ\s*\.?\s*μ\.?|a\.?f\.?m\.?|vat(?:\s*(?:id|number|no\.?))?)(?![a-zα-ω])/u;

export function noteVat(notes: Note[]) {
  // A newer explicit correction or an ambiguous note supersedes older numbers.
  for (const note of notes) {
    const text = normalize(note.text);
    const marked = labelled.test(text);
    if (
      marked &&
      /(?:λαθοσ|ακυρο|διαγραφ|λανθασμεν|invalid|wrong|χωρισ αφμ|δεν (?:ισχυει|εχουμε|εδωσε))/.test(text)
    )
      return;
    const values = new Set<string>();
    for (const found of text.matchAll(/(?<!\d)(?:el|gr)?\s*(\d(?:[ .-]?\d){8})(?![ .-]?\d)/gu)) {
      const vat = found[1].replace(/\D/g, '');
      if (/^0+$/.test(vat)) continue;
      const before = text.slice(0, found.index).trimEnd();
      const after = text.slice(found.index! + found[0].length).trimStart();
      if (/\d[ .-]?$/.test(before) || /(τηλ|τηλεφωνο|κινητο|phone|tel|iban|order)\s*[:=-]?$/.test(before))
        continue;
      const described = labelled.test(before.slice(-32)) || labelled.test(after.slice(0, 12));
      const checksum =
        (vat
          .slice(0, 8)
          .split('')
          .reduce((sum, d) => 2 * (sum + Number(d)), 0) %
          11) %
        10;
      if (
        described ||
        ((/^(el|gr)/.test(found[0].trim()) || checksum === Number(vat[8])) &&
          !/[a-zα-ω0-9]$/u.test(text.slice(0, found.index)))
      )
        values.add(vat);
    }
    if (values.size) return values.size === 1 ? [...values][0] : undefined;
    if (marked) return;
  }
}

// "Tomorrow" stays tied to when the salesperson wrote it, even after midnight or DST.
function callbackDetail(note: Note) {
  const found = normalize(note.text).match(
    /(σημερα|αυριο|μεθαυριο|δευτερα|τριτη|τεταρτη|πεμπτη|παρασκευη|σαββατο|κυριακη|today|tomorrow|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)(?:\s*(?:στισ|στη|at)?\s*(\d{1,2}(?::\d\d)?\s*(?:πμ|μμ|am|pm)?))?/iu,
  );
  if (!found) return;
  const day = found[1],
    time = found[2]?.trim();
  const weekdays = ['κυριακη', 'δευτερα', 'τριτη', 'τεταρτη', 'πεμπτη', 'παρασκευη', 'σαββατο'];
  const date = new Date(athensDay(new Date(note.at)) + 'T00:00:00Z');
  if (day.includes('/')) return [day, time].filter(Boolean).join(' · ');
  const weekday = weekdays.indexOf(day);
  const ahead =
    weekday >= 0
      ? (weekday + 7 - date.getUTCDay()) % 7
      : day === 'μεθαυριο'
        ? 2
        : ['αυριο', 'tomorrow'].includes(day)
          ? 1
          : 0;
  date.setUTCDate(date.getUTCDate() + ahead);
  return [date.toISOString().slice(0, 10).split('-').reverse().join('/'), time].filter(Boolean).join(' · ');
}

const declined =
  /μην (?:τον |την )?(?:ξανα)?(?:καλε|παρ|επικοινων)|δεν ενδιαφερ|δεν θελει (?:κληση|επικοινωνια)|do not call|not interested/;
function fromNote(note: Note): NextAction | undefined {
  const text = normalize(note.text).trim();
  const explicit = note.text.match(
    /(?:^|\n)\s*(?:επ[οό]μεν[οη](?: βήμα| ενέργεια)?|next(?: step)?|todo|what['’]?s next)\s*[:–-]\s*(.+)/iu,
  );
  if (explicit) return { label: explicit[1].trim().slice(0, 120), action: 'notes' };
  if (/δεν (?:ηρθε|εμφανιστηκε|προσηλθε)|no.show|αναβολη|ακυρωθηκε|μεταφορα ραντεβου/.test(text))
    return { label: 'Κλείσε νέα συνάντηση', action: /meet/.test(text) ? 'meet' : 'visit' };
  if (
    /(?:σε|μετα απο|in) (?:\d+|μια|ενα|δυο|τρεισ) (?:μην|εβδομαδ|month|week)|ξαναμιλαμε τον|μελλοντικ/.test(
      text,
    )
  )
    return { label: 'Προγραμμάτισε επικοινωνία', action: 'schedule' };
  if (
    /δεν απαντησε|αναπαντητη|ξανα\s*(?:παρ|καλε|μιλ)|παρε (?:τον|την|τηλ)|καλεσε|να (?:τον |την )?καλεσω|παρ[ε’']? (?:αυριο|σημερα)|να παρω|να (?:τον |την )?παρω|call ?back|no answer|call (?:tomorrow|today)|τηλεφωνησε (?:αυριο|τη)|παρτον|παρτην|παρω τηλ|να μιλησουμε (?:αυριο|ξανα)|επικοινωνια (?:αυριο|στις|στισ|την|τη |δευτερα|σημερα)/.test(
      text,
    )
  ) {
    return { label: 'Κάλεσε ξανά', action: 'call', detail: callbackDetail(note) };
  }
  if (
    !/δεν (?:του |τησ |την )?(?:εστειλα|σταλθηκε|εχει σταλει)|not sent/.test(text) &&
    /(?:εστειλα|σταλθηκε|εχει σταλει|εφυγε|sent).{0,30}(?:προσφορ|proposal|quote)|(?:προσφορ|proposal|quote).{0,20}(?:εσταλη|σταλθηκε|sent)|περιμενουμε απαντηση/.test(
      text,
    )
  )
    return { label: 'Ζήτησε απάντηση για την προσφορά', action: 'call' };
  if (/(?:μ[ηε]ν|δεν χρειαζεται|δεν θελει|οχι) .{0,24}(?:προσφορ|ραντεβου|meet|audit)/.test(text))
    return { label: 'Έλεγξε την τελευταία σημείωση', action: 'notes' };
  if (/(?:απερριψε|αρνηθηκε|δεν δεχτηκε|δεν αποδεχτηκε).{0,30}(?:προσφορ|τιμη|κοστοσ)/.test(text))
    return { label: 'Συζήτησε την προσφορά μαζί του', action: 'call' };
  if (
    /(?:δεχτηκε|αποδεχτηκε|συμφωνησε|εγκριθηκε|κλεισαμε deal|accepted the offer)/.test(text) &&
    !/δεν |δεν θα /.test(text)
  )
    return { label: 'Ζήτησε στοιχεία τιμολόγησης', action: 'call' };
  if (
    /(?:στειλ|να στειλ|θελει|ζητησε|ετοιμασ|να κανονισ|schedule|book|κλεισε|να κλεισ).{0,35}meet/.test(text)
  )
    return { label: 'Προγραμμάτισε Meet', action: 'meet' };
  if (
    /(?:ραντεβου|συναντηση|appointment)/.test(text) &&
    /κλεισε|να κλεισ|κανονισ|ζητησε|θελει|schedule|book/.test(text)
  )
    return { label: 'Κλείσε ραντεβού', action: 'visit' };
  if (/(?:προσφορ|κοστολογ|quotation|quote|proposal|τιμοκαταλογ)/.test(text))
    return { label: 'Ετοίμασε προσφορά', action: 'notes' };
  if (
    /(?:περιμεν|αναμονη|ζητησ|να στειλει).{0,30}(?:υλικ|στοιχει|προσβασεισ|κωδικ|brief|αρχει|προδιαγραφ|φωτογραφ|περιεχομεν)/.test(
      text,
    )
  )
    return { label: 'Ζήτησε τα στοιχεία που λείπουν', action: 'call' };
  if (/(?:ζητησ|περιμεν|στειλει|λειπει|χρειαζ|εχουμε|δωσει|δεν εδωσε).{0,25}(?:αφμ|vat|afm)/.test(text))
    return { label: 'Ζήτησε ΑΦΜ', action: 'call' };
  if (/(?:να γινει|κανε|χρειαζεται|ετοιμασε|να κανω|πρωτο|θελει|ζητησε).{0,20}audit/.test(text))
    return { label: 'Ετοίμασε το audit', action: 'notes' };
}

export function leadNext(
  lead: Context,
  events: LeadMeeting[],
  now: number,
): { next: NextAction; meeting?: LeadMeeting } {
  const since = Date.parse(lead.timer_started_at || lead.created_at);
  const meetings = events.filter(
    (e) => !['Ακυρώθηκε', 'Χάθηκε'].includes(e.stage ?? '') && (e.ends ?? e.starts) >= since,
  );
  const meeting = meetings
    .filter(
      (e) => (e.ends ?? e.starts) > now && !['Δεν προσήλθε', 'Κερδήθηκε', 'Σε σκέψη'].includes(e.stage ?? ''),
    )
    .sort((a, b) => a.starts - b.starts)[0];
  const last = meetings
    .filter((e) => (e.ends ?? e.starts) <= now)
    .sort((a, b) => (b.ends ?? b.starts) - (a.ends ?? a.starts))[0];
  const next = (): NextAction => {
    if (lead.client_id) return { label: 'Καρτέλα πελάτη', action: 'client' };
    if (lead.status === 'lost') return { label: 'Δεν ενδιαφέρεται', action: 'none' };
    if (lead.status === 'qualified') return { label: 'Σύνδεσε την καρτέλα πελάτη', action: 'convert' };
    const note = lead.notes[0];
    if (note && Date.parse(note.at) >= since && declined.test(normalize(note.text)))
      return { label: 'Έλεγξε αν πρέπει να γίνει Άκυρο', action: 'notes' };
    const recent = note && Date.parse(note.at) >= (last?.ends ?? last?.starts ?? since);
    const hint = recent && contactHint(note.text,lead.callback);
    if (hint && hint.label!=='Follow-up email') return hint;
    const vat = noteVat(lead.notes);
    if (vat)
      return { label: 'Κάν’ τον πελάτη', action: 'convert', vat, detail: 'ΑΦΜ ••••••' + vat.slice(-3) };
    if (meeting) return { label: meeting.kind === 'meet' ? 'Meet' : 'Ραντεβού', action: 'calendar' };
    if (hint) return hint;
    const notedAt = note ? Date.parse(note.at) : 0;
    const call = Date.parse(lead.call_started_at || lead.timer_started_at || lead.created_at);
    if (
      lead.status === 'retry' &&
      (!last || (last.ends ?? last.starts) < call) &&
      now - call >= 1800000 &&
      notedAt < call
    )
      return { label: 'Αναμονή για Notes', action: 'notes' };
    if (
      lead.contact &&
      (!lead.contact.activated || (lead.status === 'to_call' && lead.contact.on >= athensDay(new Date(now))))
    )
      return {
        label: 'Επικοινωνία · ' + lead.contact.service,
        detail: lead.contact.on.split('-').reverse().join('/'),
        action: lead.contact.activated ? 'call' : 'schedule',
      };
    if (note && notedAt >= (last?.ends ?? last?.starts ?? since)) {
      const hint = fromNote(note);
      if (hint) return hint;
    }
    if (last) {
      if (last.stage === 'Δεν προσήλθε')
        return { label: 'Κλείσε νέα συνάντηση', action: last.kind === 'meet' ? 'meet' : 'visit' };
      if (last.stage === 'Κερδήθηκε') return { label: 'Κάν’ τον πελάτη', action: 'convert' };
      if (last.unconfirmed || !last.ends) return { label: 'Επιβεβαίωσε τη συνάντηση', action: 'calendar' };
      return { label: 'Να κλείσεις Deal', action: 'convert' };
    }
    if (lead.status === 'booked') return { label: 'Όρισε ημερομηνία επικοινωνίας', action: 'schedule' };
    return lead.status === 'to_call'
      ? { label: 'First Call', action: 'call' }
      : { label: 'Κατέγραψε την επικοινωνία', action: 'notes' };
  };
  const action = next();
  return {
    next: action,
    meeting:
      lead.status === 'lost' ? undefined : (meeting ?? (action.action === 'calendar' ? last : undefined)),
  };
}

const athensClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Athens',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
export function meetingTime(starts: number) {
  const at = new Date(starts);
  const [year, month, day] = athensDay(at).split('-');
  const [hour, min] = athensClock.format(at).split(':');
  return (
    day +
    '/' +
    month +
    '/' +
    year.slice(-2) +
    ' · ' +
    (Number(hour) % 12 || 12) +
    (min === '00' ? '' : ':' + min) +
    (Number(hour) < 12 ? ' πμ' : ' μμ')
  );
}

import type { Audience, Channel, Draft } from './city-message-fields.ts';
import { athensDay } from './city-live-fields.ts';
import type { LeadMeeting } from './city-lead-next';

export const templates = [
  {
    id: 'initial',
    title: 'Πρώτη επαφή με νέο lead',
    subject: 'Πότε σας εξυπηρετεί να μιλήσουμε για το έργο σας;',
    email:
      'Γεια σας,\nΕυχαριστούμε που επικοινωνήσατε με την ILUMA. Θα χαρούμε να συζητήσουμε το έργο σας σε μια σύντομη κλήση. Απαντήστε σε αυτό το email για να μας πείτε πότε σας βολεύει να σας καλέσουμε.',
    sms: 'ΛΑΒΑΜΕ ΤΟ ΑΙΤΗΜΑ ΣΑΣ. ΓΡΑΨΤΕ ΜΑΣ ΣΤΟ sales@iluma.gr ΠΟΙΑ ΜΕΡΑ ΚΑΙ ΩΡΑ ΣΑΣ ΒΟΛΕΥΕΙ ΝΑ ΣΑΣ ΚΑΛΕΣΟΥΜΕ.',
    bulk: false,
  },
  {
    id: 'missed',
    title: 'Αναπάντητη κλήση',
    subject: 'Σας καλέσαμε για το αίτημά σας',
    email:
      'Γεια σας,\nΠροσπαθήσαμε να σας καλέσουμε για το αίτημά σας, αλλά δεν καταφέραμε να μιλήσουμε. Μπορείτε να μας καλέσετε στο 2110086295 ή να μας απαντήσετε με μια ώρα που σας βολεύει.',
    sms: 'ΣΑΣ ΚΑΛΕΣΑΜΕ ΓΙΑ ΤΟ ΑΙΤΗΜΑ ΣΑΣ. ΘΑ ΜΑΣ ΒΡΕΙΤΕ ΣΤΟ 2110086295 ΟΤΑΝ ΣΑΣ ΒΟΛΕΥΕΙ.',
    bulk: false,
  },
  {
    id: 'offer',
    title: 'Συνέχεια μετά την προσφορά',
    subject: 'Έχετε κάποια ερώτηση για την προσφορά μας;',
    email:
      'Γεια σας,\nΕίχατε χρόνο να δείτε την προσφορά μας; Αν θέλετε να αλλάξουμε κάτι στο αντικείμενο ή στο χρονοδιάγραμμα, γράψτε μας τι θα σας εξυπηρετούσε.\nΔείτε ξανά την προσφορά μας στον σύνδεσμο {offer_link}',
    sms: 'ΔΕΙΤΕ ΞΑΝΑ ΤΗΝ ΠΡΟΣΦΟΡΑ ΜΑΣ. ΓΙΑ ΑΠΟΡΙΕΣ Η ΑΛΛΑΓΕΣ ΚΑΛΕΣΤΕ ΜΑΣ ΣΤΟ 2110086295. {offer_link}',
    bulk: false,
  },
  {
    id: 'meet',
    title: 'Επιβεβαίωση Google Meet',
    subject: 'Η συνάντησή μας στο Google Meet στις {date}',
    email:
      'Γεια σας,\nΕπιβεβαιώνουμε τη συνάντησή μας στις {date} και ώρα {time} Ελλάδας. Για να συνδεθείτε, ανοίξτε τον σύνδεσμο {meet_link}\nΑν χρειαστεί να αλλάξουμε ώρα, απαντήστε σε αυτό το email.',
    sms: 'Η ΣΥΝΑΝΤΗΣΗ ΜΑΣ ΣΤΟ GOOGLE MEET ΕΙΝΑΙ ΣΤΙΣ {date}, ΩΡΑ {time} ΕΛΛΑΔΑΣ.\n{meet_link}',
    bulk: false,
  },
  {
    id: 'visit',
    title: 'Επιβεβαίωση ραντεβού από κοντά',
    subject: 'Το ραντεβού μας στις {date} και ώρα {time}',
    email:
      'Γεια σας,\nΘα συναντηθούμε στις {date} και ώρα {time}, στη διεύθυνση {address}. Αν χρειαστείτε οδηγίες ή θέλετε να αλλάξουμε ώρα, καλέστε μας στο 2110086295.',
    sms: 'ΤΟ ΡΑΝΤΕΒΟΥ ΜΑΣ ΕΙΝΑΙ ΣΤΙΣ {date}, ΩΡΑ {time}, ΣΤΗ ΔΙΕΥΘΥΝΣΗ {address}. ΓΙΑ ΑΛΛΑΓΕΣ ΚΑΛΕΣΤΕ ΤΟ 2110086295.',
    bulk: false,
  },
  {
    id: 'reminder',
    title: 'Υπενθύμιση για σήμερα',
    subject: 'Σας θυμίζουμε τη σημερινή μας συνάντηση στις {time}',
    email:
      'Γεια σας,\nΣας θυμίζουμε ότι η συνάντησή μας είναι σήμερα στις {time}. Αν προκύψει κάτι, καλέστε μας στο 2110086295.\n{meeting_details}',
    sms: 'ΣΑΣ ΘΥΜΙΖΟΥΜΕ ΤΗ ΣΥΝΑΝΤΗΣΗ ΜΑΣ ΣΗΜΕΡΑ ΣΤΙΣ {time}. ΑΝ ΧΡΕΙΑΣΤΕΙ ΑΛΛΑΓΗ, ΚΑΛΕΣΤΕ ΤΟ 2110086295.\n{meeting_details}',
    bulk: false,
  },
  {
    id: 'assets',
    title: 'Συγκέντρωση υλικού για το έργο',
    subject: 'Το υλικό που χρειαζόμαστε για να ξεκινήσουμε',
    email:
      'Γεια σας,\nΓια να ξεκινήσουμε τον σχεδιασμό, θα χρειαστούμε το λογότυπο, τα κείμενα και τις φωτογραφίες σας. Μπορείτε να απαντήσετε με τα αρχεία ή με έναν σύνδεσμο προς τον φάκελό τους.',
    sms: 'ΓΙΑ ΝΑ ΞΕΚΙΝΗΣΟΥΜΕ, ΣΤΕΙΛΤΕ ΜΑΣ ΤΟ ΛΟΓΟΤΥΠΟ, ΤΑ ΚΕΙΜΕΝΑ ΚΑΙ ΤΙΣ ΦΩΤΟΓΡΑΦΙΕΣ ΣΑΣ ΣΤΟ sales@iluma.gr.',
    bulk: false,
  },
  {
    id: 'design',
    title: 'Έγκριση μακέτας',
    subject: 'Η μακέτα σας είναι έτοιμη για έλεγχο',
    email:
      'Γεια σας,\nΔείτε τη μακέτα εδώ {preview_link}\nΑν σας καλύπτει, απαντήστε «Εγκρίνεται» για να προχωρήσουμε. Αν θέλετε αλλαγές, στείλτε μας τα σχόλιά σας συγκεντρωμένα σε μία απάντηση.',
    sms: 'Η ΜΑΚΕΤΑ ΣΑΣ ΕΙΝΑΙ ΕΤΟΙΜΗ. ΣΤΕΙΛΤΕ ΜΑΣ ΕΓΚΡΙΣΗ Η ΣΧΟΛΙΑ ΣΤΟ sales@iluma.gr. {preview_link}',
    bulk: false,
  },
  {
    id: 'feedback',
    title: 'Αξιολόγηση συνεργασίας',
    subject: 'Πώς ήταν η συνεργασία σας με την ILUMA;',
    email:
      'Γεια σας,\nΣας ευχαριστούμε για τη συνεργασία. Τι σας βοήθησε περισσότερο και τι θα μπορούσαμε να κάνουμε καλύτερα; Ακόμη και μια σύντομη απάντηση σε αυτό το email θα μας βοηθήσει.',
    sms: 'ΕΥΧΑΡΙΣΤΟΥΜΕ ΓΙΑ ΤΗ ΣΥΝΕΡΓΑΣΙΑ. ΓΡΑΨΤΕ ΜΑΣ ΣΤΟ sales@iluma.gr ΤΙ ΠΗΓΕ ΚΑΛΑ ΚΑΙ ΤΙ ΜΠΟΡΟΥΜΕ ΝΑ ΒΕΛΤΙΩΣΟΥΜΕ.',
    bulk: true,
  },
  {
    id: 'invitation',
    title: 'Πρόσκληση για σύντομη συζήτηση',
    subject: 'Θέλετε να συζητήσουμε το επόμενο έργο σας;',
    email:
      'Γεια σας,\nΣχεδιάζετε μια νέα ιστοσελίδα ή μια καμπάνια; Γράψτε μας τι θέλετε να πετύχετε και ποιες ώρες σας εξυπηρετούν. Μπορούμε να τα πούμε στο Google Meet ή από κοντά.',
    sms: 'ΣΧΕΔΙΑΖΕΤΕ ΝΕΑ ΙΣΤΟΣΕΛΙΔΑ Η ΚΑΜΠΑΝΙΑ? ΚΑΛΕΣΤΕ ΜΑΣ ΣΤΟ 2110086295 ΓΙΑ ΝΑ ΚΛΕΙΣΟΥΜΕ ΡΑΝΤΕΒΟΥ ΑΠΟ ΚΟΝΤΑ Η ONLINE.',
    bulk: true,
  },
  {
    id: 'closure',
    title: 'Ημέρες που το γραφείο θα είναι κλειστό',
    subject: 'Ωράριο ILUMA από {from_date} έως {to_date}',
    email:
      'Γεια σας,\nΤο γραφείο μας θα είναι κλειστό από {from_date} έως και {to_date}. Μπορείτε να μας γράψετε στο sales@iluma.gr και θα σας απαντήσουμε με την επιστροφή μας.',
    sms: 'ΤΟ ΓΡΑΦΕΙΟ ΜΑΣ ΘΑ ΕΙΝΑΙ ΚΛΕΙΣΤΟ ΑΠΟ {from_date} ΕΩΣ ΚΑΙ {to_date}. ΓΡΑΨΤΕ ΜΑΣ ΣΤΟ sales@iluma.gr ΚΑΙ ΘΑ ΑΠΑΝΤΗΣΟΥΜΕ ΜΟΛΙΣ ΕΠΙΣΤΡΕΨΟΥΜΕ.',
    bulk: true,
  },
  {
    id: 'holidays',
    title: 'Εορταστικές ευχές',
    subject: 'Καλές γιορτές από την ομάδα της ILUMA!',
    email:
      'Η ομάδα της ILUMA σας εύχεται καλά Χριστούγεννα και καλή χρονιά! Σας ευχόμαστε υγεία, όμορφες στιγμές με τους ανθρώπους σας και χρόνο για τις ιδέες που θέλετε να κάνετε πράξη.',
    sms: 'ΚΑΛΑ ΧΡΙΣΤΟΥΓΕΝΝΑ ΚΑΙ ΚΑΛΗ ΧΡΟΝΙΑ ΑΠΟ ΤΗΝ ΟΜΑΔΑ ΤΗΣ ILUMA! ΣΑΣ ΕΥΧΟΜΑΣΤΕ ΥΓΕΙΑ ΚΑΙ ΟΜΟΡΦΕΣ ΣΤΙΓΜΕΣ ΜΕ ΤΟΥΣ ΑΝΘΡΩΠΟΥΣ ΣΑΣ.',
    bulk: true,
  },
];
export const templateFields = {
  date: ['Ημερομηνία', 'date'],
  time: ['Ώρα Ελλάδας', 'time'],
  address: ['Τοποθεσία', 'text'],
  offer_link: ['Ενεργή προσφορά', 'url'],
  preview_link: ['Σύνδεσμος μακέτας', 'url'],
  meet_link: ['Σύνδεσμος Google Meet', 'url'],
  meeting_details: ['Διεύθυνση ή σύνδεσμος Meet', 'text'],
  from_date: ['Κλειστά από', 'date'],
  to_date: ['Έως και', 'date'],
} as const;
export type Field = keyof typeof templateFields;
export type Values = Partial<Record<Field, string>>;
export function choices(audience: Audience, source?: Draft['source']) {
  return templates.filter(
    (t) =>
      (t.bulk || audience === 'single') &&
      (t.id !== 'feedback' || audience === 'clients' || (source === 'client' && audience === 'single')) &&
      (t.id !== 'offer' || source === 'client'),
  );
}
export function templateCopy(id: string | undefined, channel: Channel) {
  const item = templates.find((t) => t.id === id);
  return { subject: channel === 'email' && item ? item.subject : '', body: item?.[channel] ?? '' };
}
export function neededFields(draft: Pick<Draft, 'body' | 'subject'>) {
  const message = draft.subject + ' ' + draft.body;
  return (Object.keys(templateFields) as Field[]).filter((f) => message.includes('{' + f + '}'));
}

function fieldValue(key: Field, raw?: string) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  const [label, type] = templateFields[key];
  const invalid = () => new Error('Έλεγξε το πεδίο «' + label + '».');
  if (!value || value.length > 1500 || /[{}\r\n\0]/.test(value)) throw invalid();
  if (type === 'date') {
    if (
      !/^20\d\d-\d\d-\d\d$/.test(value) ||
      !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value
    )
      throw invalid();
    return value.split('-').reverse().join('/');
  }
  if (type === 'time' && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) throw invalid();
  if (type === 'url') {
    if (!/^https:\/\/[^\s]+$/i.test(value) || !URL.canParse(value)) throw invalid();
    const u = new URL(value);
    if (
      u.username ||
      u.password ||
      (key === 'meet_link' && (u.hostname !== 'meet.google.com' || u.pathname === '/'))
    )
      throw invalid();
  }
  return value;
}

export function fillTemplate(d: Draft) {
  if (!d.template) {
    if (d.template !== undefined) throw Error('Επίλεξε πρότυπο.');
    return d;
  }
  if (!choices(d.audience, d.source).some((t) => t.id === d.template))
    throw Error('Το πρότυπο δεν είναι διαθέσιμο για αυτούς τους παραλήπτες.');
  const allowed = neededFields(templateCopy(d.template, d.channel));
  const values: Values = {};
  for (const field of neededFields(d)) {
    if (!allowed.includes(field)) throw Error('Άγνωστο πεδίο προτύπου.');
    values[field] = fieldValue(field, d.values?.[field]);
  }
  if (values.from_date && values.to_date && d.values!.from_date! > d.values!.to_date!)
    throw Error('Η ημερομηνία λήξης προηγείται της έναρξης.');
  if (d.template === 'reminder' && d.values?.date !== athensDay(new Date()))
    throw Error('Η υπενθύμιση αφορά μόνο σημερινές συναντήσεις.');
  const fill = (text: string) =>
    text.replace(/\{(\w+)\}/g, (token, key: Field) => (Object.hasOwn(values, key) ? values[key]! : token));
  return { ...d, subject: fill(d.subject || ''), body: fill(d.body) };
}

export function meetingValues(item: LeadMeeting): Values {
  const start = new Date(item.starts);
  return {
    date: athensDay(start),
    time: new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Athens',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(start),
    meet_link: item.meet ?? '',
    address: item.location ?? '',
    meeting_details: (item.kind === 'meet' ? item.meet : item.location) ?? '',
  };
}

export function privateLink(text: string, portalHost?: string) {
  const lower = text.toLowerCase();
  if (lower.includes('meet.google.com/')) return true;
  return ['city.iluma.gr', portalHost].some(host =>
    host && ['offer', 'offers', 'pay', 'p'].some(path => lower.includes(host + '/' + path + '/'))
  );
}

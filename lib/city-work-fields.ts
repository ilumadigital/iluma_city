export const stages: Record<string, string[]> = {
  board: [
    'Κλεισμένο',
    'Αλλαγές',
    'Αναμονή στοιχείων',
    'Παραγωγή',
    'Έλεγχος',
    'Αναμονή πληρωμής',
    'Εξοφλημένο',
    'Σε σκέψη',
    'Χαμένο',
    'Παραδόθηκε',
  ],
  'to-do': ['Εκκρεμεί', 'Σε εξέλιξη', 'Ολοκληρώθηκε'],
  ideas: ['Κάποτε', 'Σειρά έχει', 'Σε εξέλιξη', 'Ολοκληρώθηκε'],
  callbacks: ['Πρώτη κλήση', 'Θερμή επαφή', 'Προγραμματισμένη', 'Επικοινωνήσαμε', 'Κλειστή'],
  calendar: ['Ραντεβού', 'Κερδήθηκε', 'Σε σκέψη', 'Χάθηκε', 'Δεν προσήλθε', 'Ακυρώθηκε'],
};
export const names: Record<string, string> = {
  board: 'Πίνακας έργων',
  'to-do': 'Εργασίες',
  ideas: 'Ιδέες',
  callbacks: 'Επικοινωνίες',
  calendar: 'Ραντεβού',
};
export type WorkItem = {
  money?: ProjectLine[];
  card_id?: string;
  card_title?: string;
  card_archived?: boolean;
  card_stage?: string;
  id: string;
  kind: string;
  title: string;
  accepted?:boolean;notes: string;
  category: string;
  stage: string;
  priority: number;
  due_at: string | null;
  lead_id: string | null;
  client_id: string | null;
  assignee: string | null;
  version: number;
  archived: boolean;
  client_name: string | null;
  company_name: string | null;
  phone: string | null;
};
export type WorkList = {
  items: WorkItem[];
  profiles: { user_id: string; display_name: string }[];
  actor: string;
  editable: boolean;
  calls: number;
  target: number;
  today: string;
};
export const closed = (item: WorkItem) =>
  ['Επικοινωνήσαμε', 'Κλειστή', 'Ολοκληρώθηκε', 'Παραδόθηκε', 'Χαμένο'].includes(item.stage) ||
  (item.kind === 'calendar' && item.stage !== 'Ραντεβού');

export function meetingStage(result: string) {
  switch (result) {
    case 'Κερδήθηκε':
      return 'Κλεισμένο';
    case 'Σε σκέψη':
      return 'Σε σκέψη';
    case 'Χάθηκε':
      return 'Χαμένο';
    default:
      return null;
  }
}

export function workPeriod(day: string, period: string) {
  if (!day || period === 'day') return [day, day];
  const date = new Date(day + 'T00:00:00Z');
  if (period === 'week') date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  else date.setUTCDate(1);
  const first = date.toISOString().slice(0, 10);
  if (period === 'week') date.setUTCDate(date.getUTCDate() + 6);
  else date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return [first, date.toISOString().slice(0, 10)];
}

export type ProjectLine = {
  link: string;
  agreement: string;
  card_id: string;
  kind: 'base' | 'extra';
  deposit: boolean;
  title: string;
  currency: string;
  draft: boolean;
  total: string;
  paid: string;
  held: string;
  due: string;
  future: string;
  upfront: string;
  upfront_paid: string;
};
export function projectTotals(lines: ProjectLine[]) {
  const byCurrency = new Map<
    string,
    { total: bigint; paid: bigint; due: bigint; held: bigint; future: bigint; extras: bigint }
  >();
  for (const line of lines) {
    if (line.draft) continue;
    const sum = byCurrency.get(line.currency) ?? {
      total: BigInt(0),
      paid: BigInt(0),
      due: BigInt(0),
      held: BigInt(0),
      future: BigInt(0),
      extras: BigInt(0),
    };
    for (const field of ['total', 'paid', 'due', 'held', 'future'] as const)
      sum[field] += BigInt(line[field]);
    if (line.kind === 'extra') sum.extras += BigInt(line.total);
    byCurrency.set(line.currency, sum);
  }
  return [...byCurrency.entries()];
}

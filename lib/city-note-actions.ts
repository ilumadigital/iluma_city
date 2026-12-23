export const commands = {
  na: 'Δεν απάντησε',
  wfa: 'Αναμονή έγκρισης',
  fu: 'Follow-up',
  wff: 'Αναμονή για follow-up',
  ni: 'Δεν ενδιαφέρεται',
  bl: 'Αποκλεισμός και διαγραφή',
};
export type Command = keyof typeof commands;
export function noteAction(value: string) {
  const text = value.trim();
  // Only a standalone suffix is executable. Quoted examples, typos and embedded codes are prose.
  const match = /(?:^|\s)---[ \t]*(na|wfa|wff|fu|ni|bl)$/i.exec(text);
  const command = match?.[1].toLowerCase() as Command | undefined;
  const detail = match ? text.slice(0, match.index).trim() : text;
  const normalized = detail.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ς/g, 'σ');
  const emailed =
    /(?:εστειλα|στειλαμε|εστειλε|σταλθηκε|εσταλη|απεστειλα|sent)[^.!?\n]{0,40}(?:e[- ]?mail|με[ιϊ]λ|mail)|(?:e[- ]?mail|mail)[^.!?\n]{0,20}(?:sent|σταλθηκε|εσταλη)/.test(
      normalized,
    ) &&
    !/(?:δεν|μην|not|didn['’]t|never)[^.!?\n]{0,45}(?:στειλ|σταλ|εσταλη|εφυγε|sent|send)|not sent|[;?]\s*$/.test(
      normalized,
    );
  return { command, detail, emailed };
}
export function nextCall(today: string) {
  const date = new Date(today + 'T12:00Z');
  do {
    date.setUTCDate(date.getUTCDate() + 1);
  } while ([0, 6].includes(date.getUTCDay()));
  return date.toISOString().slice(0, 10) + 'T10:00';
}
export const contactHint = (text: string, callback?: string | null) => {
  const { command, detail, emailed } = noteAction(text);
  const info = detail.replace(/\s+/g, ' ').slice(0, 145);
  if (command === 'na' && callback === null)
    return { label: 'Όρισε νέα επανάκληση', action: 'notes' as const, detail: 'Η επανάκληση ακυρώθηκε' };
  if (command === 'na')
    return {
      label: 'Επανάκληση',
      action: 'call' as const,
      detail: callback
        ? callback.slice(0, 10).split('-').reverse().join('/') + ' · ' + callback.slice(11, 16)
        : 'Δεν απάντησε',
    };
  if (command === 'wfa' || command === 'wff' || command === 'fu')
    return { label: commands[command], action: 'notes' as const, detail: info };
  if (emailed)
    return {
      label: 'Follow-up email',
      action: 'notes' as const,
      detail: 'Στάλθηκε email · Αναμονή απάντησης',
    };
};

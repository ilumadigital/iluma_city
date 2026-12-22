const athensDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Athens', year: 'numeric', month: '2-digit', day: '2-digit',
});

// Subtract calendar days from the Athens date, even across a DST change.
export function depositCutoff(now = new Date()) {
  const day = new Date(athensDay.format(now) + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() - 3);
  return day.toISOString().slice(0, 10);
}

export function isOldDeposit(receivedOn: string, declaredOn?: string | null, now = new Date()) {
  const cutoff = depositCutoff(now);
  return Boolean((receivedOn && receivedOn <= cutoff) || (declaredOn && declaredOn <= cutoff));
}

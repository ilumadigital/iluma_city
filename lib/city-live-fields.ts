export const leadNames = {
  to_call: 'ΝΕΟ',
  retry: 'Contacted',
  qualified: 'Qualified',
  booked: 'Μελλοντικό',
  lost: 'Άκυρο',
};
export function leadClock(created: string, now: number) {
  const seconds = Math.max(0, Math.min(86400, Math.ceil((Date.parse(created) + 86400000 - now) / 1000)));
  const time = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
  return { seconds, time, color: seconds <= 7200 ? 'red' : seconds <= 28800 ? 'orange' : 'green' };
}
export const athensDay = (now: Date) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Athens',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
export function recentTransmission(
  row: { source: string; issue_date: string; cancelled_by_mark?: string | null },
  today: string,
) {
  const age = Date.parse(today) - Date.parse(row.issue_date);
  return row.source === 'transmitted' && !row.cancelled_by_mark && age >= 0 && age < 7 * 86400000;
}

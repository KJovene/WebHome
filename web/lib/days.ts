export type DayBucket = 'today' | 'yesterday' | 'older';

const DAY_MS = 86_400_000;
const parisDate = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** Days since the epoch of the Paris calendar day `ts` falls on. */
function parisDay(ts: number): number {
  const parts = parisDate.formatToParts(ts);
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return Date.UTC(get('year'), get('month') - 1, get('day')) / DAY_MS;
}

/** Which logbook day `ts` belongs to, by Paris calendar days (a future time counts as today). */
export function dayBucket(ts: number, now: number): DayBucket {
  const ago = parisDay(now) - parisDay(ts);
  if (ago <= 0) return 'today';
  return ago === 1 ? 'yesterday' : 'older';
}

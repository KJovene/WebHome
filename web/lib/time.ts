const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Age of `ts` relative to `now`, in short French: "à l'instant", "il y a 5 min", "il y a 2 h", "il y a 3 j". */
export function relativeFr(ts: number, now: number): string {
  const ago = now - ts;
  if (ago < MIN) return "à l'instant";
  if (ago < HOUR) return `il y a ${Math.floor(ago / MIN)} min`;
  if (ago < DAY) return `il y a ${Math.floor(ago / HOUR)} h`;
  return `il y a ${Math.floor(ago / DAY)} j`;
}

const dayFormat = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const clockFormat = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const shortClockFormat = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });

/** "mer. 17 déc." */
export const formatDay = (d: Date): string => dayFormat.format(d);

/** "14:32:07", or "14:32" without seconds. */
export const formatClock = (d: Date, seconds = true): string =>
  (seconds ? clockFormat : shortClockFormat).format(d);

/**
 * Time left on a running job: the pace since the first reading, projected over
 * what remains. Null until there is a pace to go on (or when done).
 */
export function timeLeft(first: { at: number, p: number }, now: number, p: number): number | null {
  if (p >= 1 || p - first.p < 0.01 || now <= first.at) return null
  return ((now - first.at) / (p - first.p)) * (1 - p)
}

/** "4 min", "1 h 05", "<1 min". */
export function formatTimeLeft(ms: number): string {
  const min = Math.round(ms / 60_000)
  if (min < 1) return '<1 min'
  if (min < 60) return `${min} min`
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`
}

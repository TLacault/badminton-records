import type { BadnetHead, Draw, Event, Format, Listing, OurReg, RegState, Summary } from '~~/shared/tournaments'
import { detectFormat, haversineKm, HOME, regState } from '~~/shared/tournaments'

/**
 * The tournament dashboard's rows: one stored `tournaments` row turned into
 * what the table prints, plus the filters and sorts the toolbar drives.
 */

export interface StoredTournament {
  id: string
  poona: string
  name: string
  start_date: string
  end_date: string | null
  listing: Listing
  badnet: BadnetHead | null
  summary: Summary | null
  badnet_error: string | null
  badnet_fetched_at: string | null
  opened_at: string | null
  first_seen_at: string
}

export const EVENTS: Event[] = ['SH', 'SD', 'DH', 'DD', 'MX']

export interface TournamentRow {
  id: string
  name: string
  city: string
  department: string | null
  km: number | null
  start: string
  end: string
  /** Days until it starts (negative once started). */
  inDays: number
  state: RegState
  opensAt: string | null
  closesAt: string | null
  /** Days until registrations close / open, when that is ahead. */
  closesInDays: number | null
  opensInDays: number | null
  players: number | null
  capacity: number | null
  /** Players past the cap, or on a printed waiting list. */
  waitlist: number
  events: Event[]
  sublevels: string[]
  category: string
  eligible: boolean
  coefficient: number
  format: Format
  formatSure: boolean
  price: number | null
  priceMax: number | null
  maxDraws: number | null
  ours: { name: string, licence: string, regs: OurReg[] }[]
  registered: boolean
  queued: boolean
  /** Our best event here by expected points. */
  pick: { event: Event, expected: number, best: number } | null
  summary: Summary | null
  draws: Draw[]
  notes: string
  /** Opened in the last 48 h: worth a look today. */
  fresh: boolean
  badnetUrl: string
  myffbadUrl: string
  mapsUrl: string | null
  error: string | null
  fetchedAt: string | null
  raw: StoredTournament
}

const DAY = 864e5
const days = (iso: string, now: Date) => Math.ceil((new Date(iso).getTime() - now.getTime()) / DAY)

export function decorateTournament(t: StoredTournament, us: { name: string, licence: string }[], now: Date): TournamentRow {
  const l = t.listing
  const head = t.badnet
  const state = regState(l, head, now)
  const opensAt = head?.opensAt ?? (l.registrationDate ? `${l.registrationDate}T${(l.registrationTime ?? '00:00').slice(0, 5)}` : null)
  const closesAt = head?.closesAt ?? (l.limitDate ? `${l.limitDate}T${(l.limitTime ?? '23:59').slice(0, 5)}` : null)
  const events = l.discipline.split(/[,\s]+/).map(s => (s === 'DX' ? 'MX' : s)).filter((e): e is Event => EVENTS.includes(e as Event))
  const prices = (head?.prices ?? []).map(p => p.amount)
  const ours = us.map(u => ({ ...u, regs: t.summary?.ours[u.licence] ?? [] }))
  const all = Array.isArray(t.summary?.estimates) ? t.summary.estimates : []
  const fmtFrom = all.find(e => e.event === 'DH') ?? all[0]
  const fmt = fmtFrom ? { format: fmtFrom.format, sure: fmtFrom.formatSure } : detectFormat(head?.notes ?? '', head?.draws ?? [])
  // Once we are in, the points that matter are those of the events we entered.
  const entered = new Set<Event>(ours.flatMap(o => o.regs.map(r => ({ S: 'SH', D: 'DH', M: 'MX' } as const)[r.discipline])))
  const picks = entered.size ? all.filter(e => entered.has(e.event)) : all
  const pick = picks.length ? picks.reduce((a, b) => (b.expected > a.expected ? b : a)) : null
  const over = head?.players != null && head.capacity != null ? Math.max(0, head.players - head.capacity) : 0
  return {
    id: t.id,
    name: t.name,
    city: l.location ?? '',
    department: l.department,
    km: l.latitude != null && l.longitude != null ? Math.round(haversineKm(HOME, [l.latitude, l.longitude])) : null,
    start: t.start_date,
    end: t.end_date ?? t.start_date,
    inDays: days(`${t.start_date}T00:00`, now),
    state,
    opensAt,
    closesAt,
    closesInDays: closesAt && closesAt > now.toISOString() ? days(closesAt, now) : null,
    opensInDays: opensAt && opensAt > now.toISOString() ? days(opensAt, now) : null,
    players: head?.players ?? null,
    capacity: head?.capacity ?? null,
    waitlist: Math.max(over, head?.waitlist?.length ?? 0),
    events,
    sublevels: l.sublevel.split(/[,\s]+/).filter(Boolean),
    category: l.category,
    // Seniors, and something a man can enter: a women-only event is not for us.
    eligible: (t.summary?.eligible ?? /adulte|sen/i.test(l.category)) && events.some(e => e === 'SH' || e === 'DH' || e === 'MX'),
    coefficient: t.summary?.coefficient ?? 1,
    format: fmt.format,
    formatSure: fmt.sure,
    price: prices.length ? Math.min(...prices) : null,
    priceMax: prices.length ? Math.max(...prices) : null,
    maxDraws: head?.maxDraws ?? null,
    ours,
    registered: ours.some(o => o.regs.length > 0),
    queued: ours.some(o => o.regs.some(r => r.waiting !== null)),
    pick: pick ? { event: pick.event, expected: pick.expected, best: pick.best } : null,
    summary: t.summary,
    draws: head?.draws ?? [],
    notes: head?.notes ?? '',
    // Opened in the last 48 h, and watched opening: seen closed at least an hour before.
    fresh: !!t.opened_at && now.getTime() - new Date(t.opened_at).getTime() < 2 * DAY
      && new Date(t.opened_at).getTime() - new Date(t.first_seen_at).getTime() > 36e5,
    badnetUrl: head?.eventId ? `https://badnet.fr/tournoi/public?eventid=${head.eventId}` : `https://badnet.fr/tournoi/public?poona=${t.poona}`,
    myffbadUrl: `https://myffbad.fr/tournoi/details/${t.id}`,
    mapsUrl: l.location ? `https://www.google.com/maps/search/${encodeURIComponent(`${l.location} badminton`)}` : null,
    error: t.badnet_error,
    fetchedAt: t.badnet_fetched_at,
    raw: t,
  }
}

// ─── Filters ─────────────────────────────────────────────────────────────────

export type StateFilter = 'open' | 'soon' | 'waitlist' | 'closed' | 'ongoing' | 'past'

export interface Filters {
  q: string
  states: StateFilter[]
  onlyEligible: boolean
  onlyOurs: boolean
  maxKm: number | null
  events: Event[]
  /** Hide promobads and other low-stake events (coefficient under 1). */
  hideLowStake: boolean
}

export function defaultFilters(): Filters {
  return { q: '', states: ['open', 'soon', 'waitlist'], onlyEligible: true, onlyOurs: false, maxKm: 200, events: [], hideLowStake: false }
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

export function filterTournaments(rows: TournamentRow[], f: Filters): TournamentRow[] {
  const q = fold(f.q.trim())
  return rows.filter((r) => {
    // A tournament we are in always shows unless explicitly searched away:
    // it is the one thing on this page you must never lose track of.
    const ourPass = r.registered && r.state !== 'past'
    if (q && !fold(`${r.name} ${r.city} ${r.department ?? ''} ${r.raw.listing.organizerInitials ?? ''}`).includes(q)) return false
    if (f.onlyOurs && !r.registered) return false
    if (ourPass) return true
    if (f.states.length && !f.states.includes(r.state as StateFilter)) return false
    if (f.onlyEligible && !r.eligible) return false
    if (f.maxKm != null && r.km != null && r.km > f.maxKm) return false
    if (f.events.length && !f.events.some(e => r.events.includes(e))) return false
    if (f.hideLowStake && r.coefficient < 1) return false
    return true
  })
}

// ─── Sort ────────────────────────────────────────────────────────────────────

export type SortKey = 'date' | 'closes' | 'points' | 'distance' | 'price' | 'fill' | 'name' | 'stake'

const STATE_ORDER: Record<RegState, number> = { open: 0, waitlist: 1, soon: 2, ongoing: 3, closed: 4, unknown: 5, past: 6 }

export function sortRows(rows: TournamentRow[], key: SortKey, dir: 'asc' | 'desc'): TournamentRow[] {
  const sign = dir === 'asc' ? 1 : -1
  const nullsLast = (a: number | null, b: number | null) => (a == null ? (b == null ? 0 : 1) : b == null ? -1 : sign * (a - b))
  const value: Record<SortKey, (r: TournamentRow) => number | string | null> = {
    date: r => r.start,
    closes: r => r.closesInDays ?? (r.opensInDays != null ? 1000 + r.opensInDays : null),
    points: r => r.pick?.expected ?? null,
    distance: r => r.km,
    price: r => r.price,
    fill: r => (r.players != null && r.capacity ? r.players / r.capacity : null),
    name: r => r.name,
    stake: r => r.coefficient,
  }
  const get = value[key]
  return [...rows].sort((a, b) => {
    const va = get(a)
    const vb = get(b)
    const primary = typeof va === 'string' || typeof vb === 'string'
      ? sign * String(va ?? '').localeCompare(String(vb ?? ''), 'fr')
      : nullsLast(va as number | null, vb as number | null)
    return primary || STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.start.localeCompare(b.start)
  })
}

/**
 * "Worth it": open (or opening) tournaments we can play and are not in yet,
 * ranked by expected points, then by best case. Low-stake events only make
 * the list when cheap, which is how the two of you weigh them.
 */
export function recommendations(rows: TournamentRow[], maxKm: number | null, n = 3): TournamentRow[] {
  return rows
    .filter(r => (r.state === 'open' || r.state === 'soon' || r.state === 'waitlist') && r.eligible && !r.registered && r.pick)
    .filter(r => maxKm == null || r.km == null || r.km <= maxKm)
    .filter(r => r.coefficient >= 1 || (r.price ?? 99) <= 10)
    .sort((a, b) => (b.pick!.expected - a.pick!.expected) || (b.pick!.best - a.pick!.best) || (a.state === 'waitlist' ? 1 : 0) - (b.state === 'waitlist' ? 1 : 0))
    .slice(0, n)
}

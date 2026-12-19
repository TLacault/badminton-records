/**
 * Tournament planner logic, shared by the refresh job (server) and the admin
 * dashboard (browser): registration state, format, our registrations and the
 * ranking points a tournament is worth.
 *
 * Points follow the FFBaD per-match system in force since 1 Sept 2025 (grid
 * revised 1 Sept 2026): every match moves points between the two sides by the
 * gap between their cotes, times the competition's stake coefficient. Source:
 * Badmania's explainer of règlement 03.06 annexe 1, édition 2026/1 (the
 * official PDF could not be read). If the federation changes the grid, the two
 * tables below are the only place to edit.
 */

export type Discipline = 'S' | 'D' | 'M'

/** What the scrapers store; see server/utils/badnet.ts for the field notes. */
export interface Entry {
  licence: string
  name: string
  club: string
  gender: 'H' | 'F' | null
  category: string
  ranks: Record<Discipline, string | null>
  points: Record<Discipline, number | null>
  regs: Partial<Record<Discipline, { status: string, partner: string | null }>>
}

export interface Draw { name: string, discipline: string, entries: number, capacity: number | null, unit: string }

export interface BadnetHead {
  eventId: number
  players: number | null
  capacity: number | null
  opensAt: string | null
  opensClubAt: string | null
  closesAt: string | null
  statusText: string | null
  prices: { label: string, amount: number }[]
  maxDraws: number | null
  drawDate: string | null
  cpphDate: string | null
  notes: string
  draws: Draw[]
  waitlist: string[] | null
}

/** The MyFFBaD search row we keep (a subset of what the site sends). */
export interface Listing {
  competitionId: string
  number: string
  name: string
  location: string | null
  department: string | null
  latitude: number | null
  longitude: number | null
  startDate: string
  endDate: string | null
  registrationDate: string | null
  registrationTime: string | null
  limitDate: string | null
  limitTime: string | null
  isRegistrationOpen: boolean
  isCircuit: boolean
  isTeamPlayed: boolean
  discipline: string
  sublevel: string
  category: string
  registrationSoftware: string | null
  organizer: string | null
  organizerInitials: string | null
}

// ─── Points ──────────────────────────────────────────────────────────────────

/** [gap floor, higher wins, higher loses, lower wins, lower loses] */
type GridRow = readonly [number, number, number, number, number]

export const SINGLES_GRID: readonly GridRow[] = [
  [1000, 3, 0, 70, 28],
  [800, 4, 1, 60, 26],
  [600, 6, 3, 50, 24],
  [400, 8, 7, 41, 22],
  [300, 10, 9, 35, 20],
  [200, 12, 11, 29, 18],
  [100, 15, 12, 24, 16],
  [50, 18, 13, 22, 15],
  [0, 20, 14, 20, 14],
]

/** Pairs: the gap is between the two pairs' average cotes. */
export const PAIRS_GRID: readonly GridRow[] = [
  [1000, 6, 0, 140, 56],
  [800, 8, 2, 120, 52],
  [600, 12, 6, 100, 48],
  [400, 16, 14, 82, 44],
  [300, 20, 18, 70, 40],
  [200, 24, 22, 58, 36],
  [100, 30, 24, 48, 32],
  [50, 36, 26, 44, 30],
  [0, 40, 28, 40, 28],
]

/** Share of the pair's points that goes to its weaker player, by the gap inside the pair. */
const SPLIT: readonly [number, number][] = [
  [1000, 0.75], [900, 0.71], [800, 0.68], [700, 0.64], [600, 0.61], [500, 0.57], [400, 0.54], [0, 0.5],
]

/**
 * Win chance for the side `gap` points above the other. The federation
 * publishes none; this logistic matches Badmania's figures (60% at 150, 81% at
 * 500, 95% at 900) within a few points.
 */
export function winChance(gap: number): number {
  return 1 / (1 + 10 ** (-gap / 800))
}

/** Points we win and lose in one match, before the stake coefficient. */
export function exchange(ours: number, theirs: number, pairs: boolean) {
  const gap = Math.abs(ours - theirs)
  const row = (pairs ? PAIRS_GRID : SINGLES_GRID).find(r => gap >= r[0])!
  return ours >= theirs ? { win: row[1], loss: row[2] } : { win: row[3], loss: row[4] }
}

/** Expected change for us from one match, before the coefficient. */
export function expectedPoints(ours: number, theirs: number, pairs: boolean): number {
  const { win, loss } = exchange(ours, theirs, pairs)
  const p = winChance(ours - theirs)
  return p * win - (1 - p) * loss
}

/** The weaker partner's share (the stronger gets the rest). */
export function weakerShare(a: number, b: number): number {
  const gap = Math.abs(a - b)
  return SPLIT.find(r => gap >= r[0])![1]
}

/**
 * The stake coefficient, from the name: Badnet and MyFFBaD carry no type
 * field. Championships and circuits name themselves; everything else counts 1.
 */
export function stakeCoefficient(name: string, isCircuit = false): number {
  const n = name.toLowerCase()
  if (/promobad|promo-bad|promo bad/.test(n)) return 0.2
  if (/championnats? de france/.test(n)) return 1.5
  if (/championnats? (r[ée]gion|de ligue|de nouvelle)/.test(n)) return 1.4
  if (/championnats? (d[ée]partement|de gironde|du \d|des? [a-z-]+ \d{2})/.test(n)) return 1.3
  if (/championnat/.test(n)) return 1.3
  if (/(circuit|troph[ée]e).*(r[ée]gional|ligue)|(r[ée]gional|ligue).*(circuit|troph[ée]e)/.test(n)) return 1.2
  if (isCircuit || /circuit|troph[ée]e/.test(n)) return 1.1
  return 1
}

// ─── Format ──────────────────────────────────────────────────────────────────

export type Format = 'single-pool' | 'pools-ko' | 'ko' | 'unknown'

/**
 * Single pools or pools then knock-out. Organisers say so in their notes when
 * they say it at all; otherwise a series capped at six entries can only be one
 * pool. `sure` is false when the answer is a guess from the caps.
 */
export function detectFormat(notes: string, draws: Draw[]): { format: Format, sure: boolean } {
  const n = notes.toLowerCase()
  if (/poules? uniques?|poule unique|une seule poule/.test(n)) return { format: 'single-pool', sure: true }
  if (/sortie de poules?|poules? (puis|suivies?|et) .{0,30}(élimination|elimination|tableau|phase)|phase finale|1\/[248]/.test(n)) {
    return { format: 'pools-ko', sure: true }
  }
  if (/élimination directe|elimination directe/.test(n)) return { format: 'ko', sure: true }
  const caps = draws.map(d => d.capacity).filter((c): c is number => !!c && c > 1)
  if (caps.length && caps.every(c => c <= 6)) return { format: 'single-pool', sure: false }
  if (caps.length) return { format: 'pools-ko', sure: false }
  return { format: 'unknown', sure: false }
}

// ─── Draws by discipline ─────────────────────────────────────────────────────

export type Event = 'SH' | 'SD' | 'DH' | 'DD' | 'MX'
export const EVENT_DISCIPLINE: Record<Event, Discipline> = { SH: 'S', SD: 'S', DH: 'D', DD: 'D', MX: 'M' }

/** Draws of one event, waiting-list pseudo-draws (`DH LA`) left out. */
export function drawsOf(draws: Draw[], event: Event): Draw[] {
  return draws.filter(d => d.discipline.toUpperCase() === event && !/\bLA\b/.test(d.name))
}

/** Entries registered in an event: men for SH/DH, women for SD/DD, everyone for MX. */
function inEvent(e: Entry, event: Event): boolean {
  const d = EVENT_DISCIPLINE[event]
  if (!e.regs[d]) return false
  if (event === 'MX') return true
  const status = e.regs[d]!.status.toUpperCase()
  // Badnet writes either "Inscrit" or the draw's own name ("SH oui"). The
  // name, when present, settles men vs women; otherwise gender does.
  if (/^(SH|SD|DH|DD)\b/.test(status)) return status.startsWith(event)
  return event.endsWith('H') ? e.gender === 'H' : e.gender === 'F'
}

/** `(R3)` in a status: third on the waiting list. */
export function waitingPosition(status: string): number | null {
  const m = /\(R(\d+)\)|listes? d'attente|list\.? att|\bLA\b|attente/i.exec(status)
  return m ? Number(m[1] ?? 0) : null
}

export interface Side {
  /** Licences: one for singles, two for a pair. */
  licences: string[]
  names: string[]
  rating: number
  waiting: boolean
  /** Badnet's status for the entry: often the series once the draw is made (`DH S5`). */
  status: string
}

/**
 * Everyone entered in an event, as sides: singles players, or pairs matched by
 * partner name. A player whose partner is not (yet) registered counts alone at
 * their own cote; it is their likely level all the same.
 */
export function sidesOf(entries: Entry[], event: Event): Side[] {
  const d = EVENT_DISCIPLINE[event]
  const pool = entries.filter(e => inEvent(e, event))
  const pairs = d !== 'S'
  const byName = new Map(entries.map(e => [fold(e.name), e]))
  const seen = new Set<string>()
  const sides: Side[] = []
  for (const e of pool) {
    if (seen.has(e.licence)) continue
    seen.add(e.licence)
    const own = e.points[d] ?? 400
    const waiting = waitingPosition(e.regs[d]!.status) !== null
    // Badnet prints "Recherche de partenaire" where a name would go.
    const partnerName = pairs && !/recherche/i.test(e.regs[d]!.partner ?? '') ? e.regs[d]!.partner : null
    const partner = partnerName ? byName.get(fold(partnerName)) : undefined
    if (partner) seen.add(partner.licence)
    const theirs = partner?.points[d] ?? own
    sides.push({
      licences: partner ? [e.licence, partner.licence] : [e.licence],
      names: partner ? [e.name, partner.name] : partnerName ? [e.name, partnerName] : [e.name],
      rating: pairs ? (own + theirs) / 2 : own,
      waiting,
      status: e.regs[d]!.status,
    })
  }
  return sides.sort((a, b) => b.rating - a.rating)
}

export function fold(name: string): string {
  return name.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase()
}

// ─── Estimate ────────────────────────────────────────────────────────────────

export interface Estimate {
  event: Event
  /** Our side's cote (pair average for doubles). */
  rating: number
  /** Opponents we would likely meet: the nearest cotes, one series' worth. */
  opponents: Side[]
  /** Matches we are sure to play / could play winning every one. */
  matches: number
  maxMatches: number
  /** Expected points for each of us, coefficient applied, rounded. */
  expected: number
  /** Points if we win every match. */
  best: number
  /** Field level: series min-max of the bracket we land in. */
  bracket: [number, number] | null
  /** True when the bracket is our actual series, not a guess from cotes. */
  seriesKnown: boolean
  coefficient: number
  format: Format
  formatSure: boolean
}

/**
 * Who we would play, how often, and what it is worth.
 *
 * Series are built by the organiser from the cotes, best first, so our bracket
 * is the `size` sides nearest to us in the ranked field. Size is the series
 * cap when the draws have one; otherwise 8, the usual series of two pools of
 * four. A cap above 16 is the whole event, cut into series later, so it says
 * nothing about series size. Once we are registered and Badnet prints our
 * series (`DH S5`), the bracket is that series, exactly.
 * ponytail: one series size per event; mixed-size series would need the
 * organiser's actual cut, which only exists after the draw.
 */
export function estimate(args: {
  event: Event
  rating: number
  /** For pairs: each partner's own cote, so the share of points can be split. */
  members?: [number, number]
  entries: Entry[]
  draws: Draw[]
  notes: string
  coefficient: number
  ourLicences: string[]
  /** Our status in this event, when registered. */
  ourStatus?: string | null
}): Estimate | null {
  const pairs = EVENT_DISCIPLINE[args.event] !== 'S'
  const field = sidesOf(args.entries, args.event)
    .filter(s => !s.licences.some(l => args.ourLicences.includes(l)) && !s.waiting)
  const own = drawsOf(args.draws, args.event)
  const caps = own.map(d => d.capacity).filter((c): c is number => !!c && c > 1 && c <= 16)
  const size = caps.length ? Math.round(caps.reduce((a, b) => a + b, 0) / caps.length) : 8
  const { format, sure } = detectFormat(args.notes, own)
  if (!field.length) return null

  const series = args.ourStatus && own.some(d => d.name === args.ourStatus && (d.capacity ?? 99) <= 16)
    ? field.filter(s => s.status === args.ourStatus)
    : []
  const opponents = series.length
    ? series
    : [...field]
        .sort((a, b) => Math.abs(a.rating - args.rating) - Math.abs(b.rating - args.rating))
        .slice(0, Math.max(1, size - 1))
        .sort((a, b) => b.rating - a.rating)

  const n = opponents.length
  // Single pool: everyone once. Pools then KO: a pool of four (3 matches),
  // then up to log2(size/2) rounds. Straight KO: one guaranteed match.
  const koRounds = Math.max(1, Math.ceil(Math.log2(Math.max(2, size / 2))))
  const matches = format === 'single-pool' ? n : format === 'ko' ? 1 : Math.min(3, n)
  const maxMatches = format === 'single-pool' ? n : format === 'ko' ? Math.ceil(Math.log2(n + 1)) : Math.min(3, n) + koRounds

  const share = pairs && args.members
    ? (Math.min(...args.members) === args.members[0] ? weakerShare(...args.members) : 1 - weakerShare(...args.members))
    : 1
  const scale = (pairs ? share : 1) * args.coefficient
  const evPerMatch = opponents.reduce((sum, o) => sum + expectedPoints(args.rating, o.rating, pairs), 0) / n
  const winPerMatch = opponents.reduce((sum, o) => sum + exchange(args.rating, o.rating, pairs).win, 0) / n
  return {
    event: args.event,
    rating: Math.round(args.rating),
    opponents,
    matches,
    maxMatches,
    expected: Math.round(evPerMatch * matches * scale),
    best: Math.round(winPerMatch * maxMatches * scale),
    bracket: [Math.round(opponents.at(-1)!.rating), Math.round(opponents[0]!.rating)],
    seriesKnown: series.length > 0,
    coefficient: args.coefficient,
    format,
    formatSure: sure,
  }
}

// ─── Registration state ──────────────────────────────────────────────────────

export type RegState = 'past' | 'ongoing' | 'soon' | 'open' | 'waitlist' | 'closed' | 'unknown'

/**
 * Badnet's own dates win over MyFFBaD's flag, which lags. "waitlist" means you
 * can still register but will queue: more players than the cap, or a waiting
 * list already printed.
 */
export function regState(listing: Listing, head: BadnetHead | null, now: Date): RegState {
  const today = now.toISOString().slice(0, 10)
  const end = listing.endDate ?? listing.startDate
  if (end < today) return 'past'
  if (listing.startDate <= today) return 'ongoing'
  const stamp = now.toISOString().slice(0, 16)
  const opens = head?.opensAt ?? (listing.registrationDate ? `${listing.registrationDate}T${(listing.registrationTime ?? '00:00').slice(0, 5)}` : null)
  const closes = head?.closesAt ?? (listing.limitDate ? `${listing.limitDate}T${(listing.limitTime ?? '23:59').slice(0, 5)}` : null)
  if (head?.statusText && /ferm/i.test(head.statusText)) return 'closed'
  if (closes && closes < stamp) return 'closed'
  if (opens && opens > stamp) return 'soon'
  if (!head && !listing.isRegistrationOpen) return opens ? 'closed' : 'unknown'
  const over = head?.players != null && head.capacity != null && head.players >= head.capacity
  if (over || (head?.waitlist?.length ?? 0) > 0) return 'waitlist'
  return 'open'
}

export interface OurReg { discipline: Discipline, status: string, partner: string | null, waiting: number | null }

/** One of us in a tournament's entries: what they registered for. */
export function registrationsOf(entries: Entry[], licence: string): OurReg[] {
  const e = entries.find(x => x.licence === licence)
  if (!e) return []
  return (Object.entries(e.regs) as [Discipline, { status: string, partner: string | null }][])
    .map(([discipline, r]) => ({ discipline, status: r.status, partner: r.partner, waiting: waitingPosition(r.status) }))
}

/** Distance in km between two points, for "how far from Talence". */
export function haversineKm(a: [number, number], b: [number, number]): number {
  const rad = (x: number) => (x * Math.PI) / 180
  const dLat = rad(b[0] - a[0])
  const dLng = rad(b[1] - a[1])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}

/**
 * Can a senior play here? MyFFBaD lists the categories a tournament takes:
 * youth-only (Poussins…Juniors) and veteran-only ones are not for us.
 */
export function openToSeniors(category: string): boolean {
  return /adulte|senior|\bsen\b/i.test(category)
}

/** Talence, where distances are measured from. */
export const HOME: [number, number] = [44.808, -0.588]

// ─── Stored summary ──────────────────────────────────────────────────────────

export type Ratings = Record<string, Record<Discipline, number>>

export interface Summary {
  /** Per licence of ours: what they registered for here. */
  ours: Record<string, OurReg[]>
  /** Our sides here: the DH pair, each of us in SH and MX. `who` = licences. */
  estimates: (Estimate & { who: string[] })[]
  /** Sides per event (pairs for doubles) and how many queue. */
  field: Partial<Record<Event, { sides: number, waiting: number, avg: number }>>
  coefficient: number
  /** Takes seniors at all (not a youth or veteran-only event). */
  eligible: boolean
  /** Our cotes at refresh time, per licence (same on every row). */
  ratings: Ratings
}

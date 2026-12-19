import type { Database } from '~/types/database.types'
import type { BadnetHead, Entry, Event, Listing, Ratings, Summary } from '~~/shared/tournaments'
import type { requireAdmin } from './auth'
import { HOME_PAIR } from '~/utils/players'
import { estimate, fold, openToSeniors, regState, registrationsOf, sidesOf, stakeCoefficient } from '~~/shared/tournaments'
import { BadnetScrapeError, fetchBadnetEvent } from './badnet'
import { extractFlight, extractResults, MyffbadScrapeError } from './myffbad'
import { upstream } from './upstream'

/**
 * The tournament planner's refresh: MyFFBaD's public tournament search for the
 * Nouvelle-Aquitaine league, then each tournament's Badnet page, then what it
 * is worth to Tim and Adrien. One row per tournament in `tournaments`.
 */

const SEARCH_URL = 'https://myffbad.fr/recherche/tournoi'
/** Nouvelle-Aquitaine, as MyFFBaD's search addresses the league. */
const LEAGUE = '3301'
/** How far back the list reaches, so a tournament just played stays visible. */
const PAST_DAYS = 45
/** Badnet pages per run, stalest first: keeps one run well inside the function timeout. */
const BADNET_PER_RUN = 45
/** Parallel requests to someone else's site. Low on purpose. */
const CONCURRENCY = 4

type Client = Awaited<ReturnType<typeof requireAdmin>>['client']

const str = (v: unknown) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim())
const numOrNull = (v: unknown) => (str(v) !== null && Number.isFinite(Number(v)) ? Number(v) : null)

export function normaliseListing(row: Record<string, unknown>): Listing | null {
  const id = str(row.competitionId)
  const startDate = str(row.startDate)
  if (!id || !startDate) return null
  const org = (row.organizer ?? {}) as Record<string, unknown>
  return {
    competitionId: id,
    number: str(row.number) ?? '',
    name: str(row.name) ?? 'Tournoi',
    location: str(row.location),
    department: str(org.department),
    latitude: numOrNull(row.latitude),
    longitude: numOrNull(row.longitude),
    startDate,
    endDate: str(row.endDate),
    registrationDate: str(row.registrationDate),
    registrationTime: str(row.registrationTime),
    limitDate: str(row.limitDate),
    limitTime: str(row.limitTime),
    isRegistrationOpen: row.isRegistrationOpen === true,
    isCircuit: row.isCircuit === true,
    isTeamPlayed: Number(row.isTeamPlayed) === 1,
    discipline: str(row.discipline) ?? '',
    sublevel: str(row.sublevel) ?? '',
    category: str(row.category) ?? '',
    registrationSoftware: str(row.registrationSoftware),
    organizer: str(org.name),
    organizerInitials: str(org.initials),
  }
}

async function searchPage(page: number, dateFrom: string) {
  const query = new URLSearchParams({ isFirstLoad: 'false', league: LEAGUE, dateFrom, page: String(page) })
  const res = await upstream(`${SEARCH_URL}?${query}`)
  if (res.status !== 200) throw new MyffbadScrapeError(`MyFFBaD tournament search answered ${res.status}`)
  const flight = extractFlight(res.text)
  const rows = extractResults(flight)
  if (!rows) throw new MyffbadScrapeError('MyFFBaD tournament search returned no results block: the page changed.')
  const maxPages = Number(/"maxPages":(\d+)/.exec(flight)?.[1] ?? 1)
  return { rows, maxPages }
}

export async function listTournaments(now = new Date()): Promise<Listing[]> {
  const dateFrom = new Date(now.getTime() - PAST_DAYS * 864e5).toISOString().slice(0, 10)
  const first = await searchPage(1, dateFrom)
  const pages = [first.rows]
  for (let p = 2; p <= Math.min(first.maxPages, 30); p += 1) pages.push((await searchPage(p, dateFrom)).rows)
  const seen = new Map<string, Listing>()
  for (const row of pages.flat()) {
    const l = normaliseListing(row)
    if (l) seen.set(l.competitionId, l)
  }
  return [...seen.values()]
}

async function pool<T>(items: T[], run: (item: T) => Promise<void>) {
  const queue = [...items]
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item)
  }))
}

export interface Us { key: 'tim' | 'adrien', name: string, licence: string, gender: 'H' | 'F' }

/** Tim and Adrien, with their licences from the roster. */
export async function homePair(client: Client): Promise<Us[]> {
  const { data } = await client.from('players').select('first_name, last_name, ffbad_license')
  return HOME_PAIR.map((h, i) => {
    const row = (data ?? []).find(p => fold(p.first_name) === fold(h.first_name) && fold(p.last_name) === fold(h.last_name))
    return { key: i === 0 ? 'tim' : 'adrien', name: h.first_name, licence: row?.ffbad_license ?? '', gender: 'H' } as Us
  }).filter(u => u.licence)
}

/**
 * Our cotes: the freshest Badnet list we appear on (latest CPPH date). Badnet
 * prints every registered player's points per discipline; MyFFBaD's search
 * only has one global number.
 */
export function ourRatings(rows: { badnet: unknown, entries: unknown }[], us: Us[]): Ratings {
  const out: Ratings = {}
  const sorted = [...rows].sort((a, b) =>
    String((b.badnet as BadnetHead | null)?.cpphDate ?? '').localeCompare(String((a.badnet as BadnetHead | null)?.cpphDate ?? '')))
  for (const u of us) {
    for (const r of sorted) {
      const e = (r.entries as Entry[] | null)?.find(x => x.licence === u.licence)
      if (e) {
        out[u.licence] = { S: e.points.S ?? 400, D: e.points.D ?? 400, M: e.points.M ?? 400 }
        break
      }
    }
  }
  return out
}


/** Everything the dashboard shows that needs the full entry list. */
export function summarise(listing: Listing, head: BadnetHead | null, entries: Entry[], us: Us[], ratings: Ratings): Summary {
  const coefficient = stakeCoefficient(listing.name, listing.isCircuit)
  const ours: Summary['ours'] = {}
  for (const u of us) ours[u.licence] = registrationsOf(entries, u.licence)

  const field: Summary['field'] = {}
  const estimates: Summary['estimates'] = []
  const offered = new Set(listing.discipline.split(/[,\s]+/).map(s => (s === 'DX' ? 'MX' : s)))
  const ourLicences = us.map(u => u.licence)
  for (const event of ['SH', 'DH', 'MX'] as Event[]) {
    if (!offered.has(event)) continue
    const sides = sidesOf(entries, event)
    if (sides.length) {
      field[event] = {
        sides: sides.length,
        waiting: sides.filter(x => x.waiting).length,
        avg: Math.round(sides.reduce((a, x) => a + x.rating, 0) / sides.length),
      }
    }
    if (!entries.length || !openToSeniors(listing.category)) continue
    const status = (licence: string, d: 'S' | 'D' | 'M') => ours[licence]?.find(r => r.discipline === d)?.status ?? null
    const base = { event, entries, draws: head?.draws ?? [], notes: head?.notes ?? '', coefficient, ourLicences }
    if (event === 'DH' && us.length === 2 && us.every(u => ratings[u.licence])) {
      const [a, b] = us.map(u => ratings[u.licence]!.D) as [number, number]
      const est = estimate({ ...base, rating: (a + b) / 2, members: [a, b], ourStatus: status(us[0]!.licence, 'D') })
      if (est) estimates.push({ ...est, who: us.map(u => u.licence) })
    }
    if (event === 'SH') {
      // Singles: each of us on our own.
      for (const u of us) {
        if (!ratings[u.licence]) continue
        const est = estimate({ ...base, rating: ratings[u.licence]!.S, ourStatus: status(u.licence, 'S') })
        if (est) estimates.push({ ...est, who: [u.licence] })
      }
    }
    if (event === 'MX') {
      // Mixed: our partner is unknown until we register, so the field is
      // judged as a partner of our own mixed cote; a registered pair uses its real average.
      for (const u of us) {
        if (!ratings[u.licence]) continue
        const mine = registrationsOf(entries, u.licence).find(r => r.discipline === 'M')
        const partner = mine?.partner ? entries.find(e => fold(e.name) === fold(mine.partner!)) : undefined
        const own = ratings[u.licence]!.M
        const rating = partner ? (own + (partner.points.M ?? 400)) / 2 : own
        const est = estimate({ ...base, rating, members: [own, partner?.points.M ?? own], ourStatus: mine?.status })
        if (est) estimates.push({ ...est, who: [u.licence] })
      }
    }
  }
  for (const e of estimates) e.opponents = e.opponents.slice(0, 12)
  return { ours, estimates, field, coefficient, eligible: openToSeniors(listing.category), ratings }
}

export interface RefreshReport {
  listed: number
  badnet: number
  failed: { name: string, error: string }[]
  ms: number
}

/**
 * Lists the league's tournaments, refreshes the stalest Badnet pages of the
 * ones not yet played, then rebuilds every summary (our cotes may have moved).
 */
export async function refreshTournaments(client: Client, opts: { force?: string[] } = {}): Promise<RefreshReport> {
  const started = Date.now()
  const now = new Date()
  const listings = await listTournaments(now)
  const today = now.toISOString().slice(0, 10)

  const { data: existing, error } = await client.from('tournaments').select('id, badnet, entries, badnet_fetched_at, badnet_error, opened_at')
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  const known = new Map((existing ?? []).map(r => [r.id, r]))

  const due = listings
    .filter(l => l.registrationSoftware === 'Badnet' && l.number && (l.endDate ?? l.startDate) >= today && !l.isTeamPlayed)
    .sort((a, b) => String(known.get(a.competitionId)?.badnet_fetched_at ?? '').localeCompare(String(known.get(b.competitionId)?.badnet_fetched_at ?? '')))
  const pick = new Set([
    ...(opts.force ?? []),
    ...due.slice(0, BADNET_PER_RUN).map(l => l.competitionId),
  ])

  const fetched = new Map<string, { head: BadnetHead | null, entries: Entry[] | null, error: string | null }>()
  const failed: RefreshReport['failed'] = []
  await pool(listings.filter(l => pick.has(l.competitionId)), async (l) => {
    try {
      const { entries, ...head } = await fetchBadnetEvent(l.number)
      fetched.set(l.competitionId, { head, entries, error: null })
    }
    catch (cause) {
      const message = cause instanceof BadnetScrapeError ? cause.message : `Badnet: ${(cause as Error).message}`
      fetched.set(l.competitionId, { head: null, entries: null, error: message })
      failed.push({ name: l.name, error: message })
    }
  })

  const us = await homePair(client)
  const merged = listings.map((l) => {
    const prev = known.get(l.competitionId)
    const got = fetched.get(l.competitionId)
    const head = (got?.head ?? prev?.badnet ?? null) as BadnetHead | null
    const entries = (got?.entries ?? prev?.entries ?? null) as Entry[] | null
    return { l, prev, got, head, entries }
  })
  const ratings = ourRatings(merged.map(m => ({ badnet: m.head, entries: m.entries })), us)

  const rows = merged.map(({ l, prev, got, head, entries }) => {
    const state = regState(l, head, now)
    return {
      id: l.competitionId,
      poona: l.number,
      name: l.name,
      start_date: l.startDate,
      end_date: l.endDate,
      listing: l as unknown as Database['public']['Tables']['tournaments']['Insert']['listing'],
      badnet: head as unknown as Database['public']['Tables']['tournaments']['Insert']['badnet'],
      entries: entries as unknown as Database['public']['Tables']['tournaments']['Insert']['entries'],
      summary: summarise(l, head, entries ?? [], us, ratings) as unknown as Database['public']['Tables']['tournaments']['Insert']['summary'],
      badnet_error: got ? got.error : prev?.badnet_error ?? null,
      badnet_fetched_at: got?.head ? now.toISOString() : prev?.badnet_fetched_at ?? null,
      // First refresh that saw it open. One that arrives already open gets its
      // first-seen time, which the dashboard does not count as "just opened".
      opened_at: prev?.opened_at ?? (state === 'open' || state === 'waitlist' ? now.toISOString() : null),
      listed_at: now.toISOString(),
    }
  })

  // ponytail: one upsert of every row (~150); chunk it if the league ever lists thousands.
  const { error: writeError } = await client.from('tournaments').upsert(rows)
  if (writeError) throw createError({ statusCode: 500, statusMessage: writeError.message })

  return { listed: listings.length, badnet: [...fetched.values()].filter(f => f.head).length, failed, ms: Date.now() - started }
}

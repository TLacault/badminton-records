import { upstream } from './upstream'

/**
 * Scraper for a tournament's public page on badnet.fr, read anonymously.
 *
 * Badnet is an i-click app: the page is an empty shell, and every block is a
 * POST to /index.php naming an action hash (`ic_a`) and the event id, answered
 * with an HTML fragment. The PHP session (cookies `PHPSESSID` + `ic_csrf`)
 * must be carried from the first GET, and the csrf value is echoed in each POST.
 *
 *   GET  /tournoi/public?poona=<n°>        → shell, cookies, the header loader
 *   POST header loader                      → name, dates, counts, tab hashes
 *   POST "Présentation" tab                 → prices, draws, notes
 *   POST "Inscriptions" tab → "Toutes"      → every registered player
 *   POST "Liste d'attente"                  → the waiting list, unless hidden
 *
 * Action hashes are read from each fragment rather than hard-coded, so a
 * renamed action only breaks if the page's structure changes too. When it
 * does, `BadnetScrapeError` says so rather than storing an empty tournament.
 */

const BASE = 'https://badnet.fr'

export class BadnetScrapeError extends Error {}

export type Discipline = 'S' | 'D' | 'M'

export interface BadnetEntry {
  licence: string
  /** As Badnet prints it: `PERRIN Célia`. */
  name: string
  club: string
  gender: 'H' | 'F' | null
  category: string
  ranks: Record<Discipline, string | null>
  points: Record<Discipline, number | null>
  /** Registration per discipline: status text (`Inscrit`, …) and partner name. */
  regs: Partial<Record<Discipline, { status: string, partner: string | null }>>
}

export interface BadnetDraw {
  /** `DH S3`, `SH P10/P11`, `MX LA`… */
  name: string
  /** `SH`, `SD`, `DH`, `DD`, `MX`, or the first word when unknown. */
  discipline: string
  entries: number
  capacity: number | null
  /** `paires` or `joueurs`. */
  unit: string
}

export interface BadnetEvent {
  eventId: number
  name: string
  /** Players registered, then the cap: `128/110` means 18 past the cap. */
  players: number | null
  capacity: number | null
  opensAt: string | null
  opensClubAt: string | null
  closesAt: string | null
  /** The red line under the dates: `Inscriptions fermées`, `Inscriptions ouvertes`… */
  statusText: string | null
  prices: { label: string, amount: number }[]
  maxDraws: number | null
  drawDate: string | null
  cpphDate: string | null
  notes: string
  draws: BadnetDraw[]
  entries: BadnetEntry[]
  /** Licences on the waiting list; null when the organiser hides it. */
  waitlist: string[] | null
}

const decodeEntities = (s: string) => s
  .replace(/&quot;/g, '"').replace(/&#0?39;/g, '\'').replace(/&apos;/g, '\'')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')

/** Tags out, entities decoded, whitespace collapsed. */
export function textOf(html: string): string {
  return decodeEntities(html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]*>/g, ' '))
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim()
}

/** `19/10/2026 12:00` → `2026-10-19T12:00`; `27/12/2026` → `2026-12-27`. */
export function frDate(raw: string | undefined | null): string | null {
  const m = /(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/.exec(raw ?? '')
  if (!m) return null
  return `${m[3]}-${m[2]}-${m[1]}${m[4] ? `T${m[4]}:${m[5]}` : ''}`
}

/** `1 030.00` → 1030. */
function num(raw: string | undefined): number | null {
  if (!raw) return null
  const n = Number(raw.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of tag.matchAll(/data-([a-z_0-9-]+)="([^"]*)"/g)) out[m[1]!] = decodeEntities(m[2]!)
  return out
}

/** The `<span … data-ic_a>` tab whose label is `label`. */
function tabHash(html: string, label: string): string | null {
  const re = new RegExp(`data-ic_a="([0-9a-f]{32})"[^>]*>\\s*${label}\\s*<`)
  return re.exec(html)?.[1] ?? null
}

export function parseHeader(html: string) {
  const eventId = Number(/eventid=(\d+)/.exec(html)?.[1] ?? 0)
  const name = textOf(/<h1>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? '')
  if (!eventId || !name) {
    throw new BadnetScrapeError('Badnet event header has no event id or name: the page changed, see server/utils/badnet.ts.')
  }
  const count = /Nombre de joueurs\s*:\s*(\d+)(?:\s*\/\s*(\d+))?/.exec(html)
  const limit = (label: string) => frDate(new RegExp(`${label}\\s*<span>([^<]*)</span>`).exec(html)?.[1])
  return {
    eventId,
    name,
    players: count ? Number(count[1]) : null,
    capacity: count?.[2] ? Number(count[2]) : null,
    opensClubAt: limit('Ouverture des inscriptions joueurs du club'),
    opensAt: limit('Ouverture des inscriptions'),
    closesAt: limit('Fermeture des inscriptions'),
    statusText: textOf(/<div class="limit">[\s\S]*?<p class="alert">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? '') || null,
    infoHash: tabHash(html, 'Présentation'),
    regsHash: tabHash(html, 'Inscriptions'),
  }
}

export function parsePresentation(html: string) {
  const prices: BadnetEvent['prices'] = []
  const tarifs = /<div class="tarifs">([\s\S]*?)<div class="infos">/.exec(html)?.[1] ?? ''
  for (const row of tarifs.matchAll(/<tr>\s*<td>([^<]*)<\/td>\s*<td class="montant">([^<]*)<\/td>/g)) {
    const amount = num(row[2]!.replace('€', ''))
    if (amount !== null) prices.push({ label: textOf(row[1]!), amount })
  }
  const info = (label: string) => /<span>([^<]*)<\/span>([^<]*)</.exec(
    html.slice(html.indexOf(label) - 10),
  )?.[2]?.trim()
  const draws: BadnetDraw[] = []
  for (const m of html.matchAll(/<div class="b-jauge"><div>([^<]+)<\/div>\s*<div class="count">([^<]*)<\/div>/g)) {
    const name = textOf(m[1]!)
    const count = /(\d+)(?:\s*\/\s*(\d+))?\s*(\S+)?/.exec(m[2]!)
    draws.push({
      name,
      discipline: name.split(/\s+/)[0]!,
      entries: count ? Number(count[1]) : 0,
      capacity: count?.[2] ? Number(count[2]) : null,
      unit: count?.[3] ?? '',
    })
  }
  return {
    prices,
    maxDraws: num(html.includes('Tableaux max') ? info('Tableaux max') : undefined),
    drawDate: frDate(html.includes('Date du tirage') ? info('Date du tirage') : null),
    cpphDate: frDate(html.includes('Date du CPPH') ? info('Date du CPPH') : null),
    notes: textOf(/Notes des organisateurs<\/h2>\s*<div>([\s\S]*?)<\/div>\s*<\/div>/.exec(html)?.[1] ?? ''),
    draws,
  }
}

const DISCIPLINE_LABEL: Record<string, Discipline> = { Simple: 'S', Double: 'D', Mixte: 'M' }

/** The registrations table (also the waiting list's): one entry per row. */
export function parseEntries(html: string): BadnetEntry[] {
  const body = /<tbody>([\s\S]*?)<\/tbody>/.exec(html)?.[1]
  if (!body) return []
  const entries: BadnetEntry[] = []
  for (const tr of body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const seen: Record<string, number> = {}
    const e: BadnetEntry = {
      licence: '', name: '', club: '', gender: null, category: '',
      ranks: { S: null, D: null, M: null },
      points: { S: null, D: null, M: null },
      regs: {},
    }
    let lastStatus: Discipline | null = null
    let lastRank: Discipline | null = null
    for (const td of tr[1]!.matchAll(/<td data-label="([^"]*)"[^>]*>([\s\S]*?)<\/td>/g)) {
      const label = decodeEntities(td[1]!)
      const value = textOf(td[2]!.replace(/<span class="material-icons">[^<]*<\/span>/g, ''))
      const n = (seen[label] = (seen[label] ?? 0) + 1)
      const d = DISCIPLINE_LABEL[label]
      if (label === 'H/F') e.gender = value === 'H' || value === 'F' ? value : null
      else if (label === 'Licence') e.licence = value
      else if (label === 'Nom') e.name = value
      else if (label === 'Club') e.club = value
      else if (label === 'Cat') e.category = value
      else if (d && n === 1) { e.ranks[d] = value || null; lastRank = d }
      else if (label === 'Pts' && lastRank) { e.points[lastRank] = num(value); lastRank = null }
      else if (d && n === 2) {
        lastStatus = d
        if (value) e.regs[d] = { status: value, partner: null }
      }
      else if (label === 'Partenaire' && lastStatus) {
        const reg = e.regs[lastStatus]
        if (reg) reg.partner = value || null
        lastStatus = null
      }
    }
    if (e.licence) entries.push(e)
  }
  return entries
}

/** One anonymous Badnet session, for one event. */
async function session(poona: string) {
  let jar: Record<string, string> = {}
  const keep = (cookies: string[]) => {
    for (const c of cookies) {
      const i = c.indexOf('=')
      if (i > 0) jar[c.slice(0, i)] = c.slice(i + 1)
    }
  }
  const cookie = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ')

  const first = await upstream(`${BASE}/tournoi/public?poona=${encodeURIComponent(poona)}`)
  if (first.status !== 200) throw new BadnetScrapeError(`Badnet answered ${first.status} for Poona ${poona}`)
  keep(first.cookies)

  async function post(data: Record<string, string>) {
    const body = new URLSearchParams({
      ...data,
      ic_ajax: '1',
      ic_width: '1440',
      ic_height: '900',
      ic_csrf: decodeURIComponent(jar.ic_csrf ?? ''),
    })
    const res = await upstream(`${BASE}/index.php`, { method: 'POST', body, cookie: cookie() })
    keep(res.cookies)
    if (res.status !== 200) throw new BadnetScrapeError(`Badnet answered ${res.status} to an ajax call`)
    return res.text
  }
  return { shell: first.text, post }
}

export async function fetchBadnetEvent(poona: string): Promise<BadnetEvent> {
  const { shell, post } = await session(poona)
  const loader = /<div[^>]*data-mustache="1"[^>]*>/.exec(shell)?.[0]
  if (!loader) throw new BadnetScrapeError('Badnet page has no content loader: the page changed.')
  const headerHtml = await post({ ...attrs(loader), poona })
  if (headerHtml.includes('Tournoi inconnu')) throw new BadnetScrapeError('Not published on Badnet yet')
  if (headerHtml.includes('est caché par l\'organisateur')) {
    throw new BadnetScrapeError('Tournament hidden by its organiser')
  }
  const header = parseHeader(headerHtml)
  const eventid = String(header.eventId)

  const [presHtml, regsTab] = await Promise.all([
    header.infoHash ? post({ ic_a: header.infoHash, ic_t: 'content', eventid }) : Promise.resolve(''),
    header.regsHash ? post({ ic_a: header.regsHash, ic_t: 'content', eventid }) : Promise.resolve(''),
  ])
  const allHash = /data-ic_a="([0-9a-f]{32})"[^>]*>\s*Toutes\s*</.exec(regsTab)?.[1]
  const waitHash = /data-ic_a="([0-9a-f]{32})"[^>]*>\s*Liste d'attente\s*</.exec(regsTab)?.[1]
  const [allHtml, waitHtml] = await Promise.all([
    allHash ? post({ ic_a: allHash, ic_t: 'content_display', eventid }) : Promise.resolve(''),
    waitHash ? post({ ic_a: waitHash, ic_t: 'content_display', eventid }) : Promise.resolve(''),
  ])

  const { infoHash: _i, regsHash: _r, ...head } = header
  return {
    ...head,
    ...parsePresentation(presHtml),
    entries: parseEntries(allHtml),
    waitlist: !waitHtml || /cachées/.test(waitHtml) ? null : parseEntries(waitHtml).map(e => e.licence),
  }
}

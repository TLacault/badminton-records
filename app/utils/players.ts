/**
 * The personal details a match page may print beside a player's name.
 *
 * Which of them appear is a per-match choice (`matches.player_info_fields`):
 * an interclub tie wants ranks and licences on the sheet, a Tuesday evening
 * wants a first name. The vocabulary lives here so the admin checkboxes and
 * the public table can never drift apart.
 */

/**
 * Our half of the court. Matched by name against the roster rather than by a
 * hardcoded id, so the seed survives a database reset — and so that adding the
 * pair to a new match is one lookup rather than two dropdowns, every time.
 */
export const HOME_PAIR = [
  { first_name: 'Tim', last_name: 'Lacault' },
  { first_name: 'Adrien', last_name: 'Chapour' },
]

/**
 * Names compare folded: the MyFFBaD lookup normalises `LACAULT` to `Lacault`,
 * but a row typed by hand — or imported before that normalisation existed —
 * can be cased and spaced any way at all, and an exact compare would silently
 * stop matching the people this file exists to find.
 */
function fold(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('fr-FR')
}

/** Tim or Adrien: on every match, so not worth a tag on the library row. */
export function isHomePlayer(p: { first_name: string, last_name: string }): boolean {
  return HOME_PAIR.some(h => fold(h.first_name) === fold(p.first_name) && fold(h.last_name) === fold(p.last_name))
}

/** The slots a format plays: singles is 1 v 3, and 2 and 4 stay empty. */
export function formatSlots(format: string): (1 | 2 | 3 | 4)[] {
  return format === 'singles' ? [1, 3] : [1, 2, 3, 4]
}

/**
 * The match_players rows to write: only the slots the format shows. In singles
 * the home pair still sits in slot 2, hidden, and picking that partner as the
 * opponent put him in twice; the (match_id, player_id) key refused the whole
 * insert, after the old rows were deleted, so the match lost its players.
 */
export function rosterRows(matchId: string, slots: Record<number, string | null>, format: string) {
  return formatSlots(format)
    .filter(slot => slots[slot])
    .map(slot => ({ match_id: matchId, slot, player_id: slots[slot] as string }))
}

/** Player ids for slots 1 and 2, for whichever of the pair the roster holds. */
export function homePairSlots(
  roster: { id: string, first_name: string, last_name: string }[],
): Record<number, string> {
  const out: Record<number, string> = {}
  HOME_PAIR.forEach((wanted, index) => {
    const found = roster.find(
      p => fold(p.first_name) === fold(wanted.first_name)
        && fold(p.last_name) === fold(wanted.last_name),
    )
    if (found) out[index + 1] = found.id
  })
  return out
}

/**
 * The stand-in for someone whose name we do not have — a fourth player who
 * turned up once, an opponent nobody wrote down. A real roster row, so the
 * slot can be filled and the match tagged, named rather than seeded by id for
 * the same reason the home pair is.
 */
export const PLACEHOLDER_NAME = 'place holder'

/** The stand-in, if the roster holds one. Any casing, any spacing. */
export function findPlaceholder<T extends { first_name: string, last_name: string }>(
  roster: readonly T[],
): T | null {
  return roster.find(p => fold(`${p.first_name} ${p.last_name}`) === PLACEHOLDER_NAME) ?? null
}

export interface PlayerInfoSource {
  club?: string | null
  rank_singles?: string | null
  rank_doubles?: string | null
  rank_mixed?: string | null
  ffbad_license?: string | null
}

export interface PlayerInfoField {
  id: string
  label: string
  read: (player: PlayerInfoSource) => string | null
}

export const PLAYER_INFO_FIELDS: PlayerInfoField[] = [
  { id: 'club', label: 'Club', read: p => p.club || null },
  { id: 'rank_singles', label: 'Singles rank', read: p => p.rank_singles || null },
  { id: 'rank_doubles', label: 'Doubles rank', read: p => p.rank_doubles || null },
  { id: 'rank_mixed', label: 'Mixed rank', read: p => p.rank_mixed || null },
  { id: 'licence', label: 'Licence', read: p => p.ffbad_license || null },
]

/**
 * `U.S. Talence` → `UST`, `Bordeaux` → `BOR`.
 *
 * The roster stores a club as free text and has no acronym column, so one is
 * built: initials when the name is several words, the first three letters when
 * it is one. Short entries like `UST` are already the acronym and survive
 * unchanged.
 */
export function clubTag(club: string | null | undefined): string | null {
  if (!club) return null
  const words = club.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  if (!words.length) return null
  const acronym = words.length > 1
    ? words.slice(0, 3).map(w => w[0]).join('')
    : words[0]!.slice(0, 3)
  return acronym.toUpperCase()
}

/**
 * A player's page on the federation's public site.
 *
 * Derived from the licence rather than stored: the licence is already the path
 * segment MyFFBaD uses, so a second column would only be a copy that can rot.
 */
export function myffbadProfileUrl(
  licence: string | null | undefined,
): string | null {
  const trimmed = licence?.trim()
  return trimmed ? `https://myffbad.fr/joueur/${trimmed}` : null
}

/** The selected details this player actually has a value for. */
export function playerInfoChips(
  player: PlayerInfoSource | null | undefined,
  fields: readonly string[],
): { id: string, label: string, value: string }[] {
  if (!player) return []
  return PLAYER_INFO_FIELDS
    .filter(field => fields.includes(field.id))
    .map(field => ({ id: field.id, label: field.label, value: field.read(player) ?? '' }))
    .filter(chip => chip.value !== '')
}

/**
 * `Tim Lacault` → `Tim L.`
 *
 * What fits on a thumb-sized button. The surname is what goes, not the first
 * name: on a court you call people by the name you shout, and two players
 * sharing a first name are told apart by an initial rather than by a surname
 * the button has no room for.
 */
export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const last = parts[parts.length - 1]
  // `Slot 3` is a stand-in for a slot nobody has been put in yet, not a name,
  // and `Slot 3.` would be a stand-in that looks like a typo.
  if (parts.length < 2 || !last || !/\p{L}/u.test(last)) return parts.join(' ')
  return `${parts.slice(0, -1).join(' ')} ${last[0]!.toLocaleUpperCase('fr')}.`
}

/**
 * Where a rank sits, best first.
 *
 * FFBaD ranks read N1 … N3, R4 … R6, D7 … D9, P10 … P12, so the number alone
 * already orders them and the letter is only a label. Anything else — `NC`, a
 * blank, a typo — has no place on that scale and sorts after every rank rather
 * than being guessed at.
 */
export function rankOrder(rank: string | null | undefined): number {
  const match = /^\s*[nrdp](\d+)/i.exec(rank ?? '')
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY
}

/** The columns of the roster table that can be sorted on. */
export type PlayerSortKey = 'name' | 'club' | 'rank_singles' | 'rank_doubles' | 'rank_mixed'

export interface SortablePlayer {
  first_name: string
  last_name: string
  club?: string | null
  rank_singles?: string | null
  rank_doubles?: string | null
  rank_mixed?: string | null
}

/** The name as the table prints it, which is the string the name column sorts on. */
function displayName(player: SortablePlayer) {
  return `${player.first_name} ${player.last_name}`.trim()
}

/**
 * Sorts the roster by one column.
 *
 * Empty cells always sit at the bottom, whichever way the column is pointing:
 * reversing the order asks "who is ranked lowest", not "show me the people
 * with no rank at all", and a screenful of dashes is never the answer wanted.
 * Ties fall back to the name, so the order is stable to look at.
 */
export function sortPlayers<T extends SortablePlayer>(
  players: readonly T[],
  key: PlayerSortKey,
  direction: 'asc' | 'desc',
): T[] {
  const sign = direction === 'desc' ? -1 : 1
  const byName = (a: T, b: T) => displayName(a).localeCompare(displayName(b), 'fr')

  return [...players].sort((a, b) => {
    if (key === 'name') return sign * byName(a, b)

    if (key === 'club') {
      const left = a.club?.trim() ?? ''
      const right = b.club?.trim() ?? ''
      if (!left || !right) return left ? -1 : right ? 1 : byName(a, b)
      return sign * left.localeCompare(right, 'fr') || byName(a, b)
    }

    const left = rankOrder(a[key])
    const right = rankOrder(b[key])
    if (left === right) return byName(a, b)
    if (!Number.isFinite(left) || !Number.isFinite(right)) {
      return Number.isFinite(left) ? -1 : 1
    }
    return sign * (left - right)
  })
}

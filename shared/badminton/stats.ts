import type { BreakInput, DerivedMatch, RallyState, Side } from './types'
import { sideOfSlot } from './rules'

/**
 * Summaries of a tagged match, for the panels under the video.
 *
 * Everything here is read off the derived rally log — nothing is stored, and
 * nothing is asked of the tagger beyond what they already press. Lets are
 * excluded throughout: a let scores nothing and belongs to nobody, so counting
 * it would inflate rally totals and dilute every average.
 */

export interface PlayerScoring {
  slot: number
  playerId: string | null
  /** Rallies this player was credited with that their own side won. */
  pointsScored: number
  /** Rallies this player was credited with that the other side won: their errors. */
  errors: number
  /** Share of their own side's points, 0–1. Zero when the side never scored. */
  shareOfSide: number
  highlights: number
  /** Longest run of consecutive side points credited to this player. */
  bestRun: number
}

export interface SideTotals {
  side: Side
  points: number
  /** Points credited to a named player. The rest were tagged without a scorer. */
  attributed: number
  highlights: number
  /** Longest run of consecutive points won by this side, across the match. */
  bestRun: number
  /** Points won while this side was serving. */
  wonOnServe: number
}

export interface MatchStats {
  rallies: number
  lets: number
  /** Rally time only: any tagged break inside a rally's span is taken out. */
  playedSeconds: number
  /**
   * The interval at mid-set and the pauses between sets. Breaks tagged between
   * ordinary points (or before the first one) are dead time, not a break.
   */
  breakSeconds: number
  meanRallySeconds: number
  longestRally: { seconds: number, idx: number } | null
  sides: [SideTotals, SideTotals]
  /** Final (or running) score of each set, in order. */
  sets: { number: number, score: [number, number], winnerSide: Side | null }[]
}

/** Scored rallies only: lets are not points and skew every total. */
function scoringRallies(derived: DerivedMatch): RallyState[] {
  return derived.rallyStates.filter(r => !r.isLet)
}

function overlap(rally: RallyState, b: BreakInput): number {
  if (b.endsAtSeconds === null) return 0
  return Math.max(0, Math.min(rally.endsAtSeconds, b.endsAtSeconds) - Math.max(rally.startsAtSeconds, b.startsAtSeconds))
}

/** A rally runs from the previous point's end; the breaks tagged inside that span are not play. */
function duration(rally: RallyState, breaks: readonly BreakInput[]): number {
  const span = rally.endsAtSeconds - rally.startsAtSeconds
  return Math.max(0, breaks.reduce((left, b) => left - overlap(rally, b), span))
}

/**
 * Rallies a real break sits in front of: the first of every set after the
 * first, and the one after the leader reached the interval score (11 in a set
 * to 21, 8 in a set to 15).
 */
function breakHosts(derived: DerivedMatch, pointsToWin: number): RallyState[] {
  const interval = Math.ceil(pointsToWin / 2)
  const hosts: RallyState[] = []
  const all = derived.rallyStates
  all.forEach((r, i) => {
    const prev = all[i - 1]
    if (!prev) return
    if (prev.endedSet) hosts.push(r)
    else if (Math.max(...r.scoreBefore) === interval && Math.max(...prev.scoreBefore) < interval) hosts.push(r)
  })
  return hosts
}

/**
 * Per-player scoring, one row per occupied slot.
 *
 * `slotToPlayerId` decides which slots exist: a singles match maps two, a
 * doubles match four. Slots with no player are skipped rather than reported
 * empty, so callers can render the result directly.
 */
export function playerScoring(
  derived: DerivedMatch,
  slotToPlayerId: Record<number, string | null | undefined>,
): PlayerScoring[] {
  const rallies = scoringRallies(derived)

  const sidePoints: Record<Side, number> = { 1: 0, 2: 0 }
  for (const r of rallies) {
    const winner = r.scoreAfter[0] > r.scoreBefore[0] ? 1 : 2
    sidePoints[winner]++
  }

  return Object.entries(slotToPlayerId)
    .filter(([, playerId]) => Boolean(playerId))
    .map(([slotKey, playerId]) => {
      const slot = Number(slotKey)
      const side = sideOfSlot(slot as 1 | 2 | 3 | 4)
      const sideWon = (r: RallyState) => (r.scoreAfter[0] > r.scoreBefore[0] ? 1 : 2) === side
      const credited = rallies.filter(r => r.scoredByPlayerId === playerId)
      const mine = credited.filter(sideWon)

      // A run is consecutive *credited* points: any rally scored by someone
      // else — either side — ends it. Two of my points either side of my
      // partner's is not a run of three.
      let bestRun = 0
      let run = 0
      for (const r of rallies) {
        if (r.scoredByPlayerId === playerId && sideWon(r)) {
          run++
          if (run > bestRun) bestRun = run
        }
        else {
          run = 0
        }
      }

      return {
        slot,
        playerId: playerId ?? null,
        pointsScored: mine.length,
        errors: credited.length - mine.length,
        shareOfSide: sidePoints[side] ? mine.length / sidePoints[side] : 0,
        highlights: mine.filter(r => r.isHighlight).length,
        bestRun,
      }
    })
    .sort((a, b) => a.slot - b.slot)
}

function totalsFor(side: Side, rallies: RallyState[]): SideTotals {
  const won = rallies.filter(r =>
    (r.scoreAfter[0] > r.scoreBefore[0] ? 1 : 2) === side,
  )

  let bestRun = 0
  let run = 0
  for (const r of rallies) {
    if ((r.scoreAfter[0] > r.scoreBefore[0] ? 1 : 2) === side) {
      run++
      if (run > bestRun) bestRun = run
    }
    else {
      run = 0
    }
  }

  return {
    side,
    points: won.length,
    attributed: won.filter(r => r.scoredByPlayerId).length,
    highlights: won.filter(r => r.isHighlight).length,
    bestRun,
    wonOnServe: won.filter(r => r.servingSide === side).length,
  }
}

/** Whole-match totals: the grid printed under the two side columns. */
export function matchStats(
  derived: DerivedMatch,
  breaks: readonly BreakInput[] = [],
  pointsToWin = 21,
): MatchStats {
  const rallies = scoringRallies(derived)
  const playedSeconds = rallies.reduce((sum, r) => sum + duration(r, breaks), 0)

  let longestRally: MatchStats['longestRally'] = null
  for (const r of rallies) {
    const seconds = duration(r, breaks)
    if (!longestRally || seconds > longestRally.seconds) {
      longestRally = { seconds, idx: r.idx }
    }
  }

  return {
    rallies: rallies.length,
    lets: derived.rallyStates.length - rallies.length,
    playedSeconds,
    // An open break has no end yet, so it has no measurable length.
    breakSeconds: breakHosts(derived, pointsToWin)
      .reduce((sum, r) => sum + breaks.reduce((t, b) => t + overlap(r, b), 0), 0),
    meanRallySeconds: rallies.length ? playedSeconds / rallies.length : 0,
    longestRally,
    sides: [totalsFor(1, rallies), totalsFor(2, rallies)],
    sets: derived.sets.map(g => ({
      number: g.number,
      score: g.score,
      winnerSide: g.winnerSide,
    })),
  }
}

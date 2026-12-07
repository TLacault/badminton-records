import type { BreakInput, MatchConfig, RallyInput } from '../badminton'
import type { MatchInfo } from './types'
import { describe, expect, it } from 'vitest'
import { deriveMatch } from '../badminton'
import {
  boardChanges,
  buildEdit,
  chapterStamp,
  clipDescription,
  clipTitle,
  clubName,
  shortClub,
  defaultDescription,
  defaultSettings,
  defaultThumbnailLines,
  defaultTitle,
  familyForType,
  INTRO_SECONDS,
  linkFullMatch,
  readSettings,
  toOutput,
  STING_CUT_SECONDS,
  TRANSITION_SECONDS,
  validChapters,
} from '.'

/** Sets to 3 points, best of 3: short logs, real set ends. */
const CONFIG: MatchConfig = {
  format: 'doubles',
  rules: { bestOf: 3, pointsToWin: 3, winBy: 1, pointsCap: 3 },
  initialServerSide: 1,
  side1RightCourtSlot: 1,
  side2RightCourtSlot: 3,
  setStarts: [],
}

/** Side 1 wins 3-0, then side 2 wins 3-0, then side 1 wins 3-0; points 10 s apart. */
function rallies(gapAfterSet1 = 0): RallyInput[] {
  const winners = [1, 1, 1, 2, 2, 2, 1, 1, 1] as const
  let t = 0
  return winners.map((w, idx) => {
    t += 10
    if (idx === 3) t += gapAfterSet1
    return { idx, winnerSide: w, isLet: false, isHighlight: idx === 4, scoredByPlayerId: null, endedAtSeconds: t }
  })
}

const INFO: MatchInfo = {
  id: 'm1',
  format: 'doubles',
  category: 'men',
  typeSlug: 'tournament',
  eventName: 'Tournois des Vendanges',
  round: 'Quarts de finale',
  venue: 'Talence',
  playedOn: '2026-11-24',
  sides: [
    { first: ['Tim', 'Adrien'], full: ['Tim Lacault', 'Adrien Roux'], club: 'U.S. Talence', ranks: ['D7', 'P10'] },
    { first: ['Thomas', 'Anthony'], full: ['Thomas Martin', 'Anthony Leroy'], club: 'Union Saint-Bruno', ranks: [null, null] },
  ],
}

describe('toOutput', () => {
  const segs = [{ from: 0, to: 10 }, { from: 20, to: 30 }]
  it('maps kept time and collapses a cut onto its edge', () => {
    expect(toOutput(segs, 5)).toBe(5)
    expect(toOutput(segs, 15)).toBe(10)
    expect(toOutput(segs, 25)).toBe(15)
    expect(toOutput(segs, 99)).toBe(20)
  })
})

describe('buildEdit', () => {
  it('cuts a tagged break and puts a set sting on it', () => {
    // 60 s break after set 1 (which ends at 30 s).
    const derived = deriveMatch(CONFIG, rallies(60))
    const breaks: BreakInput[] = [{ idx: 0, startsAtSeconds: 32, endsAtSeconds: 88 }]
    const plan = buildEdit({ derived, breaks, sourceDuration: 160, settings: defaultSettings() })

    // The last point lands at 150: the film stops 3 s later, not at the end of the file.
    // The set break keeps its first 2 s, under the sting's card.
    expect(plan.segments).toEqual([{ from: 0, to: 34 }, { from: 88, to: 153 }])
    expect(plan.bodyDuration).toBe(99)
    expect(plan.transitions[0]).toMatchObject({ kind: 'set', setNumber: 1, score: [3, 0], at: 34 - STING_CUT_SECONDS })
    // Set 2 ends at 120 with no break: an overlaid sting, no cut.
    expect(plan.transitions[1]).toMatchObject({ kind: 'set', setNumber: 2, score: [0, 3] })
    expect(plan.transitions).toHaveLength(2)
  })

  it('cuts a break between points with no sting', () => {
    const derived = deriveMatch(CONFIG, rallies())
    const breaks: BreakInput[] = [{ idx: 0, startsAtSeconds: 12, endsAtSeconds: 18 }]
    const plan = buildEdit({ derived, breaks, sourceDuration: 100, settings: defaultSettings() })
    expect(plan.segments[0]).toEqual({ from: 0, to: 12 })
    expect(plan.transitions.every(t => t.kind === 'set')).toBe(true)
    expect(plan.transitions.some(t => t.at < 12)).toBe(false)
  })

  it('keeps a break the editor asked to keep', () => {
    const derived = deriveMatch(CONFIG, rallies(60))
    const breaks: BreakInput[] = [{ idx: 0, startsAtSeconds: 32, endsAtSeconds: 88 }]
    const plan = buildEdit({ derived, breaks, sourceDuration: 160, settings: { ...defaultSettings(), keepBreaks: [0] } })
    expect(plan.segments).toEqual([{ from: 0, to: 153 }])
  })

  it('never shows a point on the board before it is played, and ticks after it', () => {
    const derived = deriveMatch(CONFIG, rallies())
    const plan = buildEdit({ derived, breaks: [], sourceDuration: 100, settings: defaultSettings() })
    const at = (t: number) => plan.scores.find(s => t >= s.from && t < s.to)!.board.sets
    expect(at(5)).toEqual([[0, 0]])
    expect(at(10.1)).toEqual([[0, 0]]) // the point landed, the board waits a beat
    expect(at(10.5)).toEqual([[1, 0]])
    expect(at(35)).toEqual([[3, 0], [0, 0]]) // set 2 has started
    const last = plan.scores.at(-1)!
    expect(last.board.winner).toBe(1)
    expect(last.to).toBe(plan.bodyDuration)
  })

  it('shifts tag times by the source offset', () => {
    const derived = deriveMatch(CONFIG, rallies())
    const plan = buildEdit({ derived, breaks: [], sourceDuration: 120, settings: { ...defaultSettings(), sourceOffsetSeconds: 5 } })
    const at = (t: number) => plan.scores.find(s => t >= s.from && t < s.to)!.board.sets
    expect(at(12)).toEqual([[0, 0]])
    expect(at(15.5)).toEqual([[1, 0]])
  })

  it('reads the board across a clip: the score at its start, then each point a beat after it lands', () => {
    const derived = deriveMatch(CONFIG, rallies())
    // Points end at 10, 20, 30…: a clip 15 → 32 starts at 1-0 and sees 2-0 at 20.4, then the set at 30.4.
    const marks = boardChanges(derived, 15, 32)
    expect(marks.map(m => m.at)).toEqual([15, 20.4, 30.4])
    expect(marks[0]!.board.sets).toEqual([[1, 0]])
    expect(marks[1]!.board.sets).toEqual([[2, 0]])
  })

  it('trims, and drops stings that fall outside the trim', () => {
    const derived = deriveMatch(CONFIG, rallies())
    const plan = buildEdit({ derived, breaks: [], sourceDuration: 100, settings: { ...defaultSettings(), trimIn: 5, trimOut: 40 } })
    expect(plan.segments).toEqual([{ from: 5, to: 40 }])
    expect(plan.transitions.map(t => t.setNumber)).toEqual([1])
  })

  it('fills the outro with the starred rally, then the last points', () => {
    const derived = deriveMatch(CONFIG, rallies())
    const plan = buildEdit({ derived, breaks: [], sourceDuration: 100, settings: defaultSettings() })
    expect(plan.outroClips[0]).toEqual({ from: 40, to: 47.5 })
    expect(plan.outroSpeed).toBe(0.5)
  })

  it('writes chapters: one per set from 0:00, then the end', () => {
    const derived = deriveMatch(CONFIG, rallies(60))
    const breaks: BreakInput[] = [{ idx: 0, startsAtSeconds: 32, endsAtSeconds: 88 }]
    const plan = buildEdit({ derived, breaks, sourceDuration: 160, settings: defaultSettings() })
    expect(plan.chapters.map(c => c.title)).toEqual(['Set 1', 'Set 2', 'Set 3', 'Fin du match'])
    expect(plan.chapters[0]!.at).toBe(0)
    expect(plan.chapters[1]!.at).toBe(INTRO_SECONDS + 34)
    expect(plan.totalDuration).toBe(INTRO_SECONDS + 99 + 15)
  })

  it('reads partial saved settings', () => {
    const s = readSettings({ intro: false, thumbnail: { show: [false, true] } })
    expect(s.intro).toBe(false)
    expect(s.outro).toBe(true)
    expect(s.thumbnail.lines).toEqual([null, null])
    expect(s.thumbnail.show).toEqual([false, true])
  })
})

describe('text', () => {
  it('maps match types to families', () => {
    expect(familyForType('championship')).toBe('tournois')
    expect(familyForType('interclubs')).toBe('interclub')
    expect(familyForType('training')).toBe('jeux_libres')
    expect(familyForType(null)).toBe('jeux_libres')
  })

  it('writes the thumbnail lines of Tim\'s examples', () => {
    expect(defaultThumbnailLines(INFO, 'tournois')).toEqual(['TOURNOIS DES VENDANGES 2026', 'DOUBLES HOMMES • QUARTS DE FINALE'])
    expect(defaultThumbnailLines(INFO, 'interclub')).toEqual(['UNION SAINT-BRUNO', 'DOUBLES HOMMES'])
    expect(defaultThumbnailLines(INFO, 'jeux_libres')).toEqual(['DOUBLES HOMMES', 'TIM & ADRIEN  VS  THOMAS & ANTHONY'])
  })

  it('titles stay within 100 characters', () => {
    expect(defaultTitle(INFO, 'tournois')).toBe('Tournois des Vendanges 2026 | DH Quarts de finale')
    expect(defaultTitle({ ...INFO, eventName: null, round: 'Finale' }, 'tournois')).toBe('Tournois 2026 | DH Finale')
    expect(clipTitle(INFO, 'tournois')).toBe('Talence 2026 | DH Quarts de finale | Highlights')
    expect(clipTitle({ ...INFO, venue: null, round: null }, 'tournois')).toBe('Tournois des Vendanges 2026 | DH | Highlights')
    expect(clipTitle(INFO, 'tournois', 'Shorts')).toBe('Talence 2026 | DH Quarts de finale | Shorts')
    const long = { ...INFO, eventName: 'X'.repeat(90) }
    expect(defaultTitle(long, 'tournois').length).toBeLessThanOrEqual(100)
  })

  it('describes a clip as highlights pointing at the full video', () => {
    const d = clipDescription(INFO, 'tournois', 'Highlights', { setScores: [[21, 15]], winner: 0, matchUrl: null, videoId: 'abc' })
    expect(d.split('\n')[0]).toMatch(/^🏸 Highlights · Tournois des Vendanges 2026/)
    expect(d).toContain('▶️ Match complet : https://youtu.be/abc')
    expect(d).not.toContain('Chapitres')
    expect(d).toContain('#badminton #highlights')
  })

  it('points a clip at the edited match once it is up, replacing a link to anything else', () => {
    const rendered = clipDescription(INFO, 'tournois', 'Highlights', { setScores: [[21, 15]], winner: 0, matchUrl: null, videoId: null })
    expect(rendered).not.toContain('Match complet')
    const linked = linkFullMatch(rendered, 'edited12345')
    expect(linked).toContain('▶️ Match complet : https://youtu.be/edited12345')
    expect(linked.split('\n')[0]).toBe(rendered.split('\n')[0])
    const relinked = linkFullMatch(linkFullMatch(rendered, 'rawrawrawra'), 'edited12345')
    expect(relinked.match(/Match complet/g)).toHaveLength(1)
    expect(relinked).not.toContain('rawrawrawra')
  })

  it('only publishes chapters YouTube accepts', () => {
    expect(validChapters([{ at: 0, title: 'a' }, { at: 20, title: 'b' }, { at: 40, title: 'c' }], 60)).toHaveLength(3)
    expect(validChapters([{ at: 0, title: 'a' }, { at: 5, title: 'b' }, { at: 40, title: 'c' }], 60)).toEqual([])
    expect(validChapters([{ at: 3, title: 'a' }, { at: 20, title: 'b' }, { at: 40, title: 'c' }], 60)).toEqual([])
    expect(chapterStamp(3725)).toBe('1:02:05')
    expect(chapterStamp(65)).toBe('01:05')
  })

  it('describes the match with score, chapters, players and link', () => {
    const d = defaultDescription(INFO, 'tournois', {
      setScores: [[21, 17], [19, 21]],
      winner: 0,
      chapters: [{ at: 0, title: 'Intro' }, { at: 6, title: 'Set 1' }, { at: 600, title: 'Set 2' }],
      total: 1200,
      matchUrl: 'https://example.test/matches/m1',
    })
    expect(d).toContain('🏆 Score : 21-17 / 19-21 · victoire Tim & Adrien')
    // "Intro" lasts 6 s, under YouTube's 10 s: no chapters at all rather than broken ones.
    expect(d).not.toContain('Chapitres')
    expect(d).toContain('• Tim Lacault (U.S. Talence) · D7')
    expect(d).toContain('https://example.test/matches/m1')
  })
})

describe('edit maps', () => {
  it('places raw moments on the edited timeline and collapses cuts forward', async () => {
    const { mapToEdit, youtubeEditMap, clipEditMap } = await import('./editMap')
    const yt = youtubeEditMap([{ from: 10, to: 20 }, { from: 30, to: 40 }], 6)
    expect(mapToEdit(yt, 15)).toBe(11)
    expect(mapToEdit(yt, 25)).toBe(16) // cut: lands where the second span starts
    expect(mapToEdit(yt, 99)).toBe(26) // past the end
    const clip = clipEditMap([{ kind: 'intro', from: 0, to: 3, speed: 1, startsAt: 0 }, { kind: 'clip', from: 100, to: 104, speed: 2, startsAt: 3 }])
    expect(mapToEdit(clip, 102)).toBe(4)
  })
})

describe('picture adjust', async () => {
  const { adjustFilter, adjustCss, readAdjust, NO_ADJUST: NO_ADJUST_FOR_TEST } = await import('../reel/adjust')
  it('is nothing when nothing is moved, and clamps what it reads', () => {
    expect(adjustFilter(undefined)).toBe('')
    expect(adjustCss(null)).toBe('')
    expect(readAdjust({ exposure: 5, sharpness: -1, warmth: 'x' })).toMatchObject({ exposure: 1, sharpness: 0, warmth: 0 })
  })
  it('runs the colour through the look\'s LUT in BT.709, sharpening first', () => {
    expect(adjustFilter({ ...NO_ADJUST_FOR_TEST, sharpness: 0.5 })).toBe('unsharp=5:5:0.75')
    expect(adjustFilter({ ...NO_ADJUST_FOR_TEST, exposure: -0.5, sharpness: 0.5 }, '/c/look.cube'))
      .toBe('unsharp=5:5:0.75,scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=gbrp16le,lut3d=file=\'/c/look.cube\':interp=trilinear,scale=in_range=pc:out_color_matrix=bt709:out_range=tv,format=yuv420p')
  })
  it('grades a pixel: neutral is the identity, luminosity down lays black over it', async () => {
    const { gradePixel, lutData, LUT_SIZE } = await import('../reel/adjust')
    expect(gradePixel(NO_ADJUST_FOR_TEST, [0.2, 0.5, 0.9])).toEqual([0.2, 0.5, 0.9])
    gradePixel({ ...NO_ADJUST_FOR_TEST, exposure: -0.5 }, [1, 0.5, 0]).forEach((v, i) => expect(v).toBeCloseTo([0.8, 0.4, 0][i]!))
    // Red fastest: entry 1 is (1/32, 0, 0).
    expect(lutData(NO_ADJUST_FOR_TEST)[3]).toBeCloseTo(1 / (LUT_SIZE - 1))
  })
  it('older settings read with no correction', () => {
    expect(readSettings({}).adjust.exposure).toBe(0)
  })
})

describe('club names', () => {
  it('drops a trailing Badminton everywhere, and the sports-union prefix in titles', () => {
    expect(clubName('U.S.CHARTRONS BADMINTON')).toBe('U.S.CHARTRONS')
    expect(clubName('Union Sportive Talence Badminton')).toBe('Union Sportive Talence')
    expect(clubName('Badminton Omnisports Eulalien')).toBe('Badminton Omnisports Eulalien')
    expect(shortClub('U.S.CHARTRONS BADMINTON')).toBe('Chartrons')
    expect(shortClub('Union Sportive Talence Badminton')).toBe('Talence')
    expect(shortClub('Asptt Agen')).toBe('Asptt Agen')
    expect(shortClub('Ass.sm Pau')).toBe('Ass.sm Pau')
  })

  it('titles an interclub Short "Interclub Talence x Chartrons | Doubles Hommes"', () => {
    const info: MatchInfo = { ...INFO, sides: [{ ...INFO.sides[0], club: 'Union Sportive Talence Badminton' }, { ...INFO.sides[1], club: 'U.S.CHARTRONS BADMINTON' }] }
    expect(clipTitle(info, 'interclub', 'Shorts')).toBe('Interclub Talence x Chartrons | Doubles Hommes')
    expect(defaultTitle(info, 'interclub')).toBe('Interclub Talence x Chartrons 2026 | DH Quarts de finale')
    expect(defaultThumbnailLines(info, 'interclub')[0]).toBe('U.S.CHARTRONS')
  })
})

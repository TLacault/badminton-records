import type { BreakInput, RallyState } from '../badminton/types'
import { describe, expect, it } from 'vitest'
import { bookendSeconds } from './types'
import {
  bodyDuration,
  captionFor,
  clipFromRally,
  clipsFromHighlights,
  emptyProject,
  fitMusicStart,
  joins,
  layout,
  makeClip,
  newProject,
  parseProject,
  pieceAt,
  migrateSongs,
  slipClip,
  songGain,
  songSpan,
  songTimeAt,
  splitClip,
  trimClip,
  sourceTimeAt,
  timeline,
  totalDuration,
} from './project'

/** Only the fields the reel reads; the scoring engine fills the rest in life. */
function rally(idx: number, from: number, to: number, highlight = false): RallyState {
  return {
    idx,
    setNumber: 1,
    scoreBefore: [idx, 0],
    scoreAfter: [idx + 1, 0],
    servingSide: 1,
    servingSlot: 1,
    receivingSlot: 3,
    serviceCourt: 'right',
    startsAtSeconds: from,
    endsAtSeconds: to,
    isSetPoint: false,
    isMatchPoint: false,
    endedSet: false,
    endedMatch: false,
    isLet: false,
    isHighlight: highlight,
    scoredByPlayerId: null,
  }
}

describe('clipsFromHighlights', () => {
  it('pads a highlight out to the serve before it and the beat after it', () => {
    const clips = clipsFromHighlights([rally(0, 0, 30), rally(1, 30, 40, true)], [], { lead: 2, tail: 1 })

    expect(clips).toHaveLength(1)
    expect(clips[0]!.from).toBe(28)
    expect(clips[0]!.to).toBe(41)
    expect(clips[0]!.score).toBe('2–0')
  })

  it('splits the gap between two neighbouring highlights rather than overlapping them', () => {
    const clips = clipsFromHighlights(
      [rally(0, 0, 10, true), rally(1, 10, 20), rally(2, 20, 30, true)],
      [],
      { lead: 20, tail: 20 },
    )

    expect(clips[0]!.to).toBe(15)
    expect(clips[1]!.from).toBe(15)
  })

  it('leaves the dead time out, because a break is not a highlight', () => {
    const breaks: BreakInput[] = [{ idx: 0, startsAtSeconds: 12, endsAtSeconds: 60 }]
    const clips = clipsFromHighlights(
      [rally(0, 0, 12, true), rally(1, 12, 70, true)],
      breaks,
      { lead: 0, tail: 0 },
    )

    expect(clips.map(c => [c.from, c.to])).toEqual([[0, 12], [60, 70]])
  })
})

describe('layout', () => {
  it('overlaps the clips by the transition, and a cut does not', () => {
    const clips = [makeClip(0, 10), makeClip(50, 60)]
    const crossfaded = { ...emptyProject(), clips, transition: 'crossfade' as const, transitionSeconds: 1 }

    expect(layout(crossfaded).map(s => s.startsAt)).toEqual([0, 9])
    expect(bodyDuration(crossfaded)).toBe(19)
    expect(bodyDuration({ ...crossfaded, transition: 'cut' })).toBe(20)
  })

  it('skips a clip that is switched off without deleting it', () => {
    const project = {
      ...emptyProject(),
      transition: 'cut' as const,
      clips: [makeClip(0, 10), makeClip(50, 60, { enabled: false })],
    }

    expect(bodyDuration(project)).toBe(10)
    expect(project.clips).toHaveLength(2)
  })

  it('adds the bookends the server measured, joined like any other clip', () => {
    const project = {
      ...emptyProject(),
      clips: [makeClip(0, 10)],
      transition: 'crossfade' as const,
      transitionSeconds: 0.5,
    }

    expect(totalDuration(project, { intro: 4, outro: 6 })).toBe(19)
    expect(totalDuration({ ...project, intro: false }, { intro: 4, outro: 6 })).toBe(15.5)
  })

  it('is zero-length with nothing switched on, bookends or not', () => {
    expect(totalDuration({ ...emptyProject(), clips: [] }, { intro: 4 })).toBe(0)
  })
})

describe('fitMusicStart', () => {
  it('lands on the loudest window the song can offer', () => {
    // Quiet, then a chorus twenty seconds in, then quiet again.
    const peaks = Array.from({ length: 200 }, (_, i) => (i >= 80 && i < 120 ? 0.9 : 0.1))

    expect(fitMusicStart(peaks, 0.25, 10, 50)).toBeCloseTo(20, 1)
  })

  it('never starts so late that the song runs out under the reel', () => {
    const peaks = Array.from({ length: 200 }, (_, i) => (i > 180 ? 1 : 0.1))

    expect(fitMusicStart(peaks, 0.25, 30, 50)).toBeLessThanOrEqual(20)
  })

  it('opens past the intro when there is nothing to measure', () => {
    expect(fitMusicStart([], 0.25, 30, 200)).toBe(40)
  })
})

describe('captions and files', () => {
  it('names a clip after the board, unless it was renamed', () => {
    expect(captionFor(makeClip(0, 5, { setNumber: 2, score: '14–12' }))).toBe('Set 2 · 14–12')
    expect(captionFor(makeClip(0, 5, { setNumber: 2, label: 'Around the head' }))).toBe('Around the head')
  })

  it('reads a project back with the fields a newer version added', () => {
    const saved = JSON.stringify({ version: 1, name: 'Tuesday', clips: [{ from: 1, to: 4 }] })
    const project = parseProject(saved)

    expect(project.name).toBe('Tuesday')
    expect(project.clips[0]!.speed).toBe(1)
    expect(project.output).toMatchObject({ height: 2160, fps: 60 })
  })

  it('shows the scoreboard by default in landscape only, and keeps a choice per format', () => {
    expect(parseProject(JSON.stringify({})).scoreboard).toEqual({ portrait: false, landscape: true })
    expect(parseProject(JSON.stringify({ scoreboard: { portrait: true } })).scoreboard).toEqual({ portrait: true, landscape: true })
    expect(parseProject(JSON.stringify({})).orientation).toBe('portrait')
  })

  it('keeps the match details per format: off in portrait, on in landscape, by default', () => {
    const project = parseProject(JSON.stringify({ details: { landscape: { outro: false } } }))
    expect(project.details.portrait).toEqual({ intro: false, outro: false })
    expect(project.details.landscape).toEqual({ intro: true, outro: false })
    expect(bookendSeconds('portrait', project.details.portrait)).toEqual({ intro: 3.5, outro: 5 })
    expect(bookendSeconds('landscape', { intro: true, outro: true })).toEqual({ intro: 6, outro: 15 })
  })
})

/**
 * The preview drags one player along this list, so these three functions are
 * what decide which file is on screen and where its playhead should be. They
 * are tested rather than the composable around them: the composable is a
 * `requestAnimationFrame` and two element calls, and everything that can be
 * wrong about a reel's timing is here.
 */
describe('timeline', () => {
  const project = {
    ...emptyProject(),
    transition: 'crossfade' as const,
    transitionSeconds: 0.5,
    clips: [makeClip(100, 110), makeClip(200, 204, { speed: 0.5 })],
  }

  it('places the bookends around the clips, overlapping each join', () => {
    const pieces = timeline(project, { intro: 3, outro: 2 })

    expect(pieces.map(p => [p.kind, p.startsAt, p.outSeconds])).toEqual([
      ['intro', 0, 3],
      ['clip', 2.5, 10],
      // Slow motion: four seconds of match, eight seconds of film.
      ['clip', 12, 8],
      ['outro', 19.5, 2],
    ])
  })

  it('leaves a bookend out when the host has not got one', () => {
    expect(timeline(project, {}).map(p => p.kind)).toEqual(['clip', 'clip'])
  })

  it('hands back the piece on screen, and nothing past the end', () => {
    const pieces = timeline(project, { intro: 3, outro: 2 })

    expect(pieceAt(pieces, 1)?.kind).toBe('intro')
    // On a join the incoming piece wins: it is the one that keeps playing.
    expect(pieceAt(pieces, 2.6)?.clip?.from).toBe(100)
    expect(pieceAt(pieces, 15)?.clip?.from).toBe(200)
    expect(pieceAt(pieces, 21)?.kind).toBe('outro')
    expect(pieceAt(pieces, 40)).toBeNull()
  })

  it('maps film time back to where the source file has to be', () => {
    const pieces = timeline(project, { intro: 3, outro: 2 })
    const [, first, slow] = pieces

    // Two seconds into the clip is two seconds past its own in-point.
    expect(sourceTimeAt(first!, 4.5)).toBe(102)
    // Half speed: four seconds of film is two seconds of match.
    expect(sourceTimeAt(slow!, 16)).toBe(202)
  })
})

describe('editing a shot', () => {
  const clip = makeClip(10, 20, { speed: 2 })

  it('splits at a source second into two shots that meet there, and refuses a sliver', () => {
    const [a, b] = splitClip(clip, 14)!
    expect([a.from, a.to, b.from, b.to]).toEqual([10, 14, 14, 20])
    expect(b.id).not.toBe(a.id)
    expect(b.speed).toBe(2)
    expect(splitClip(clip, 10.1)).toBeNull()
  })

  it('slips the window along the match without changing its length, and stops at either end', () => {
    expect(slipClip(clip, 5)).toMatchObject({ from: 15, to: 25 })
    expect(slipClip(clip, -50)).toMatchObject({ from: 0, to: 10 })
    expect(slipClip(clip, 50, 40)).toMatchObject({ from: 30, to: 40 })
  })

  it('trims one edge, holding the other and a minimum length', () => {
    expect(trimClip(clip, 'from', 12)).toMatchObject({ from: 12, to: 20 })
    expect(trimClip(clip, 'from', 25).from).toBeCloseTo(20 - 0.4)
    expect(trimClip(clip, 'to', 50, 30).to).toBe(30)
    expect(trimClip(clip, 'to', 0).to).toBeCloseTo(10.4)
  })
})

describe('songs', () => {
  const song = { id: 's', audioId: 'abcdefghijk', title: '', url: '', duration: 30, at: 2, startAt: 10, length: null, volume: 1, fadeIn: 1, fadeOut: 2, loop: false }

  it('plays from its film second to the end of the film, or of the song when it does not loop', () => {
    expect(songSpan(song, 60)).toEqual({ from: 2, to: 22 })
    expect(songSpan({ ...song, loop: true }, 60)).toEqual({ from: 2, to: 60 })
    expect(songSpan({ ...song, length: 5 }, 60)).toEqual({ from: 2, to: 7 })
    expect(songSpan(song, 12)).toEqual({ from: 2, to: 12 })
  })

  it('fades in from its start and out to its end, silent outside', () => {
    expect(songGain(song, 1, 60)).toBe(0)
    expect(songGain(song, 2.5, 60)).toBeCloseTo(0.5)
    expect(songGain(song, 10, 60)).toBe(1)
    expect(songGain(song, 21, 60)).toBeCloseTo(0.5)
    expect(songGain(song, 22, 60)).toBe(0)
  })

  it('maps film time into the song, looping back to its top', () => {
    expect(songTimeAt(song, 2)).toBe(10)
    expect(songTimeAt({ ...song, loop: true }, 25)).toBe(3)
  })

  it('turns an older project\'s single song into a track at the start', () => {
    const music = { ...emptyProject().music, kind: 'youtube' as const, videoId: 'abcdefghijk', startAt: 42 }
    expect(migrateSongs({ music })).toMatchObject([{ audioId: 'abcdefghijk', at: 0, startAt: 42, length: null }])
    expect(migrateSongs({ music: { ...music, kind: 'file' } })).toEqual([])
    expect(migrateSongs({ music, songs: [] })).toEqual([])
  })
})

describe('clipFromRally', () => {
  it('starts after a break tagged before the point, not at the previous point', () => {
    const brk: BreakInput = { idx: 0, startsAtSeconds: 55, endsAtSeconds: 80 }
    const clip = clipFromRally(rally(1, 55, 105, true), [brk], { lead: 0, tail: 0 })
    expect([clip.from, clip.to]).toEqual([80, 105])
    expect(clipFromRally(rally(1, 55, 105, true), [], { lead: 0, tail: 0 }).from).toBe(55)
  })
})

describe('joins', () => {
  it('never lets a transition swallow a shot shorter than it', () => {
    const p = { ...emptyProject(), transition: 'crossfade' as const, transitionSeconds: 0.4, intro: true, outro: false, clips: [makeClip(575.263, 575.664), makeClip(575.361, 577.873)] }
    expect(joins([{ seconds: 3.5 }, { seconds: 0.401 }, { seconds: 2.512 }], p)).toEqual([0.2005, 0.2005])
    const [intro, short, next] = timeline(p, { intro: 3.5 })
    // The short shot keeps half of itself on screen between its two joins.
    expect(next!.startsAt - short!.startsAt).toBeCloseTo(0.2005, 4)
    expect(short!.startsAt - intro!.startsAt).toBeCloseTo(3.2995, 4)
    expect(totalDuration(p, { intro: 3.5 })).toBeCloseTo(3.5 + 0.401 + 2.512 - 0.401, 3)
  })
})

describe('a split', () => {
  it('plays straight through: no transition where the footage runs on', () => {
    const [a, b] = splitClip(makeClip(10, 20), 14)!
    const p = { ...emptyProject(), transition: 'crossfade' as const, transitionSeconds: 0.4, clips: [a!, b!, makeClip(30, 35)] }
    const [, second, third] = timeline(p)
    // The second half starts exactly where the cut was, then the next shot fades in as usual.
    expect(second!.startsAt).toBe(4)
    expect(third!.startsAt).toBeCloseTo(9.6, 6)
  })
})

describe('newProject', () => {
  it('a Short opens on black, prints the score and cuts; highlights keep the crossfade', () => {
    const short = newProject('portrait')
    expect([short.transition, short.fadeEdges, short.scoreboard.portrait]).toEqual(['cut', true, true])
    expect(newProject('landscape').transition).toBe('crossfade')
  })
})

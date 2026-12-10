import type { BreakInput, RallyState } from '../badminton/types'
import type { GradeId, Orientation, ReelClip, ReelProject, ReelSong, RenderSegment, TransitionId } from './types'
import { highlightSpans, withoutBreaks } from '../badminton/playback'
import { NO_ADJUST } from './adjust'
import { DEFAULT_DETAILS } from './types'

/**
 * Everything a reel knows how to do to itself before a pixel is drawn: how
 * long it will be, where the clips land, which slice of the song to take.
 *
 * Pure on purpose. The renderer runs on the server, the preview runs in the
 * browser, and both have to agree to the frame about what the edit *is* —
 * which they only can if neither of them is the one deciding.
 */

/** Room before a rally starts, so a clip opens on the serve and not mid-flight. */
export const DEFAULT_LEAD_SECONDS = 1.6
/** Room after the point lands, for the celebration and the shuttle settling. */
export const DEFAULT_TAIL_SECONDS = 1.4

/** Shortest clip worth keeping. Below this a cut reads as a glitch. */
export const MIN_CLIP_SECONDS = 0.4

export const GRADES: GradeId[] = ['none', 'punch', 'mono', 'warm', 'cool', 'faded']
export const TRANSITIONS: TransitionId[] = ['cut', 'crossfade', 'fadeblack', 'flash']

export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3]

let seq = 0
/** Ids only have to be unique inside one project, and to survive a save. */
export function clipId(): string {
  seq += 1
  return `c${Date.now().toString(36)}${seq.toString(36)}`
}

export function emptyProject(): ReelProject {
  return {
    version: 1,
    name: 'Untitled reel',
    matchId: null,
    videoId: null,
    matchTitle: '',
    orientation: 'portrait',
    details: JSON.parse(JSON.stringify(DEFAULT_DETAILS)),
    clips: [],
    music: {
      kind: 'none',
      url: '',
      videoId: null,
      title: '',
      startAt: 0,
      duration: 0,
      volume: 0.85,
      fadeInSeconds: 1.2,
      fadeOutSeconds: 2,
      autoFit: true,
      loop: true,
    },
    transition: 'crossfade',
    transitionSeconds: 0.4,
    intro: true,
    outro: true,
    fadeEdges: true,
    // 4K60 by default: the channel is filmed and downloaded in 4K60.
    output: { height: 2160, fps: 60, matchAudio: 0.35, brandAudio: 1 },
    scoreboard: { portrait: false, landscape: true },
    thumbnail: { lines: [null, null], show: [true, true] },
    description: null,
    adjust: { ...NO_ADJUST },
    songs: [],
  }
}

/** A new song's level: a Short keeps its music under the play, a highlights film lets it carry. */
export const SONG_VOLUME: Record<Orientation, number> = { portrait: 0.2, landscape: 0.85 }

/** A new project for a tool: a Short opens and closes on black, prints the score, cuts hard between shots and keeps the sound low. */
export function newProject(tool: Orientation): ReelProject {
  const project = emptyProject()
  if (tool === 'portrait') {
    Object.assign(project, { transition: 'cut', fadeEdges: true, scoreboard: { portrait: true, landscape: true } })
    project.output.matchAudio = 0.15
    project.music.volume = SONG_VOLUME.portrait
  }
  return project
}

export function makeClip(from: number, to: number, extra: Partial<ReelClip> = {}): ReelClip {
  return {
    id: clipId(),
    from: Math.max(0, from),
    to: Math.max(from + MIN_CLIP_SECONDS, to),
    enabled: true,
    speed: 1,
    zoom: 1,
    grade: 'none',
    label: '',
    rallyIdx: null,
    score: null,
    setNumber: null,
    ...extra,
  }
}

/**
 * The clips a match offers up on its own: one per highlighted passage, padded
 * out to the serve before it and the beat after it.
 *
 * `highlightSpans` has already merged neighbouring highlights and cut the
 * breaks out, so what arrives here is play and nothing else. The padding is
 * then clamped against the neighbouring spans — two highlights a second apart
 * must not grow into each other and show the same rally twice.
 */
export function clipsFromHighlights(
  states: readonly RallyState[],
  breaks: readonly BreakInput[] = [],
  options: { lead?: number, tail?: number, duration?: number } = {},
): ReelClip[] {
  const lead = options.lead ?? DEFAULT_LEAD_SECONDS
  const tail = options.tail ?? DEFAULT_TAIL_SECONDS
  const spans = highlightSpans(states, breaks)

  return spans.map((span, i) => {
    const previous = spans[i - 1]
    const next = spans[i + 1]
    const ceiling = options.duration && options.duration > 0 ? options.duration : Infinity
    // The gap between two passages is split down the middle rather than given
    // to whichever clip asks first: padding both from the same boundary is what
    // stops one clip's tail and the next one's lead showing the same rally.
    const floor = previous ? (previous.to + span.from) / 2 : 0
    const ceilingHere = next ? Math.min(ceiling, (span.to + next.from) / 2) : ceiling
    const from = Math.max(floor, span.from - lead)
    const to = Math.min(ceilingHere, span.to + tail)

    // The rally the passage ends on is the one whose score belongs on screen:
    // a caption is read at the end of a point, not at the start of it.
    const rally = [...states].reverse().find(s => s.startsAtSeconds < span.to && s.isHighlight)

    return makeClip(from, to, {
      rallyIdx: rally?.idx ?? null,
      score: rally ? `${rally.scoreAfter[0]}–${rally.scoreAfter[1]}` : null,
      setNumber: rally?.setNumber ?? null,
    })
  })
}

/** A single rally as a clip, for building a reel by hand off the point list. */
export function clipFromRally(
  rally: RallyState,
  breaks: readonly BreakInput[] = [],
  options: { lead?: number, tail?: number, duration?: number } = {},
): ReelClip {
  const lead = options.lead ?? DEFAULT_LEAD_SECONDS
  const tail = options.tail ?? DEFAULT_TAIL_SECONDS
  const ceiling = options.duration && options.duration > 0 ? options.duration : Infinity
  // A rally runs from the previous point's end: a break tagged in between is
  // not the point, so the clip starts where play resumed after it.
  const span = withoutBreaks({ from: rally.startsAtSeconds, to: rally.endsAtSeconds }, breaks).at(-1)
    ?? { from: rally.startsAtSeconds, to: rally.endsAtSeconds }
  return makeClip(
    Math.max(0, span.from - lead),
    Math.min(ceiling, span.to + tail),
    {
      rallyIdx: rally.idx,
      score: `${rally.scoreAfter[0]}–${rally.scoreAfter[1]}`,
      setNumber: rally.setNumber,
    },
  )
}

const ms = (seconds: number) => Math.round(seconds * 1000) / 1000

/** A clip cut in two at a source second; null when either half would be under MIN_CLIP_SECONDS. */
export function splitClip(clip: ReelClip, at: number): [ReelClip, ReelClip] | null {
  if (at - clip.from < MIN_CLIP_SECONDS || clip.to - at < MIN_CLIP_SECONDS) return null
  return [{ ...clip, to: ms(at) }, { ...clip, id: clipId(), from: ms(at) }]
}

/** The same length of footage, `delta` seconds later in the match (earlier if negative), kept inside the video. */
export function slipClip(clip: ReelClip, delta: number, sourceDuration = 0): ReelClip {
  const length = clip.to - clip.from
  const ceiling = sourceDuration > 0 ? sourceDuration : Infinity
  const from = Math.max(0, Math.min(clip.from + delta, ceiling - length))
  return { ...clip, from: ms(from), to: ms(from + length) }
}

/** One edge moved to a source second; the other holds, and the clip never drops under MIN_CLIP_SECONDS. */
export function trimClip(clip: ReelClip, edge: 'from' | 'to', at: number, sourceDuration = 0): ReelClip {
  if (edge === 'from') return { ...clip, from: ms(Math.max(0, Math.min(at, clip.to - MIN_CLIP_SECONDS))) }
  const ceiling = sourceDuration > 0 ? sourceDuration : Infinity
  return { ...clip, to: ms(Math.min(ceiling, Math.max(at, clip.from + MIN_CLIP_SECONDS))) }
}

/** How long a clip runs on screen. Slow motion makes a 4s rally last 8. */
export function outSeconds(clip: ReelClip): number {
  return Math.max(0, (clip.to - clip.from) / (clip.speed || 1))
}

/** Whether this project's current format prints the scoreboard. */
export function showsScoreboard(project: ReelProject): boolean {
  return Boolean(project.scoreboard?.[project.orientation])
}

export function activeClips(project: ReelProject): ReelClip[] {
  return project.clips.filter(c => c.enabled && c.to > c.from)
}

/**
 * Where every clip lands in the finished film.
 *
 * A transition that is not a cut overlaps its two clips, so each join gives
 * back `transitionSeconds` — which is why the reel is shorter than the sum of
 * its parts, and why the preview cannot just add the clips up.
 */
export function layout(project: ReelProject): RenderSegment[] {
  const clips = activeClips(project)
  const seconds = clips.map(outSeconds)
  const overlaps = joins(clips.map((clip, i) => ({ seconds: seconds[i]!, clip })), project)
  let cursor = 0
  return clips.map((clip, i) => {
    const placed = { clip, outSeconds: seconds[i]!, startsAt: cursor }
    cursor += seconds[i]! - (overlaps[i] ?? 0)
    return placed
  })
}

/**
 * How much each join overlaps its two pieces, in seconds, one per join:
 * the transition, but never more than half of either piece, so a shot shorter
 * than the transition is still on screen and is not swallowed by its fades.
 * Two shots that run on in the match (a split) join with a plain cut: the
 * footage plays straight through where it was cut.
 * The renderer, the preview and the timeline all lay pieces out with this.
 */
export function joins(
  pieces: readonly { seconds: number, clip?: ReelClip | null }[],
  project: Pick<ReelProject, 'transition' | 'transitionSeconds'>,
): number[] {
  const overlap = project.transition === 'cut' ? 0 : project.transitionSeconds
  return pieces.slice(1).map((b, i) => {
    const a = pieces[i]!
    if (runsOn(a.clip, b.clip)) return 0
    return Math.min(overlap, a.seconds / 2, b.seconds / 2)
  })
}

/** `b` picks up the match where `a` stops, at the same speed: a split. */
function runsOn(a?: ReelClip | null, b?: ReelClip | null): boolean {
  return Boolean(a && b && Math.abs(a.to - b.from) < 0.002 && a.speed === b.speed)
}

/** The body of the reel — the clips, without intro or outro. */
export function bodyDuration(project: ReelProject): number {
  const segments = layout(project)
  const last = segments.at(-1)
  if (!last) return 0
  return last.startsAt + last.outSeconds
}

/**
 * The whole film, bookends included.
 *
 * The bookend lengths are measured from the actual mp4s by the server, so they
 * are passed in rather than assumed: a project that has never spoken to a
 * server still lays its clips out correctly, it just does not know yet how long
 * the intro runs.
 */
export function totalDuration(
  project: ReelProject,
  bookends: { intro?: number, outro?: number } = {},
): number {
  if (!bodyDuration(project)) return 0
  const last = timeline(project, bookends).at(-1)!
  return Math.max(0, last.startsAt + last.outSeconds)
}

/** A piece of the finished film: a clip, or one of the two bookends. */
export interface TimelinePiece {
  id: string
  kind: 'intro' | 'clip' | 'outro'
  /** Null for a bookend, which has no trim, no speed and no grade. */
  clip: ReelClip | null
  /** Seconds into whichever file this piece plays from. */
  from: number
  to: number
  speed: number
  startsAt: number
  outSeconds: number
}

/**
 * The whole film, bookends included, as the preview plays it.
 *
 * The same joins as the renderer: a piece is on screen from its own `startsAt`
 * until the next one's, which is how a preview of a crossfaded reel comes out
 * the same length as the export rather than a second longer per join.
 */
export function timeline(
  project: ReelProject,
  bookends: { intro?: number, outro?: number } = {},
): TimelinePiece[] {
  const pieces: Omit<TimelinePiece, 'startsAt'>[] = []

  if (project.intro && bookends.intro) {
    pieces.push({ id: 'intro', kind: 'intro', clip: null, from: 0, to: bookends.intro, speed: 1, outSeconds: bookends.intro })
  }
  for (const clip of activeClips(project)) {
    pieces.push({
      id: clip.id,
      kind: 'clip',
      clip,
      from: clip.from,
      to: clip.to,
      speed: clip.speed,
      outSeconds: outSeconds(clip),
    })
  }
  if (project.outro && bookends.outro) {
    pieces.push({ id: 'outro', kind: 'outro', clip: null, from: 0, to: bookends.outro, speed: 1, outSeconds: bookends.outro })
  }

  const overlaps = joins(pieces.map(p => ({ seconds: p.outSeconds, clip: p.clip })), project)
  let cursor = 0
  return pieces.map((piece, i) => {
    const placed = { ...piece, startsAt: cursor }
    cursor += piece.outSeconds - (overlaps[i] ?? 0)
    return placed
  })
}

/** The piece on screen at `t`, or null past the end. */
export function pieceAt(pieces: readonly TimelinePiece[], t: number): TimelinePiece | null {
  let current: TimelinePiece | null = null
  for (const piece of pieces) {
    if (piece.startsAt > t) break
    current = piece
  }
  if (!current) return null
  const last = pieces.at(-1)!
  return t <= last.startsAt + last.outSeconds ? current : null
}

/** Where in the source file `t` lands, for the piece playing there. */
export function sourceTimeAt(piece: TimelinePiece, t: number): number {
  return piece.from + Math.max(0, t - piece.startsAt) * piece.speed
}

/** `Set 2 · 14–12`, or whatever the clip was renamed to. */
export function captionFor(clip: ReelClip): string {
  if (clip.label.trim()) return clip.label.trim()
  const parts: string[] = []
  if (clip.setNumber) parts.push(`Set ${clip.setNumber}`)
  if (clip.score) parts.push(clip.score)
  return parts.join(' · ')
}

/**
 * Where to start the song so its best `need` seconds land on the reel.
 *
 * `peaks` is a loudness envelope — one RMS reading per `interval` seconds,
 * measured server-side when the track was fetched. The window with the most
 * energy in it is the chorus, near enough; the small bonus for a loud opening
 * biases the choice towards a window that *starts* on the drop rather than one
 * that arrives at it eight bars later.
 *
 * With no envelope there is nothing to be clever with, so it opens the track a
 * fifth of the way in — past the intro of most songs, which is the one thing
 * we can say without listening.
 */
export function fitMusicStart(
  peaks: readonly number[],
  interval: number,
  need: number,
  songDuration: number,
): number {
  const latest = Math.max(0, songDuration - need)
  if (!peaks.length || interval <= 0 || need <= 0) {
    return Math.min(latest, songDuration * 0.2)
  }

  const width = Math.max(1, Math.round(need / interval))
  if (width >= peaks.length) return 0

  // Prefix sums: the window slides over a long track a few thousand times and
  // there is no reason for that to be quadratic.
  const sums: number[] = [0]
  for (let i = 0; i < peaks.length; i++) sums.push(sums[i]! + (peaks[i] ?? 0))

  const onsetWidth = Math.max(1, Math.round(width * 0.12))
  let best = 0
  let bestScore = -Infinity

  for (let start = 0; start + width <= peaks.length; start++) {
    const at = start * interval
    if (at > latest) break
    const body = (sums[start + width]! - sums[start]!) / width
    const onset = (sums[start + onsetWidth]! - sums[start]!) / onsetWidth
    const score = body + onset * 0.35
    if (score > bestScore) {
      bestScore = score
      best = at
    }
  }

  return Math.min(latest, best)
}

// ── Songs ───────────────────────────────────────────────────────────────────

/** A song on the film's clock: [from, to) in film seconds, cut at the film's end. */
export function songSpan(song: ReelSong, film: number): { from: number, to: number } {
  const from = Math.max(0, song.at)
  const playable = song.loop || !song.duration ? Infinity : Math.max(0, song.duration - song.startAt)
  const to = Math.min(film, from + Math.min(song.length ?? Infinity, playable))
  return { from, to: Math.max(from, to) }
}

/** The song's gain at film second `t`: its volume under the fade ramps, 0 outside its span (what the render's afades do). */
export function songGain(song: ReelSong, t: number, film: number): number {
  const { from, to } = songSpan(song, film)
  if (t < from || t >= to) return 0
  const fadeIn = song.fadeIn > 0 ? Math.min(1, (t - from) / song.fadeIn) : 1
  const fadeOut = song.fadeOut > 0 ? Math.min(1, (to - t) / song.fadeOut) : 1
  return song.volume * Math.max(0, Math.min(fadeIn, fadeOut))
}

/** Second of the song file heard at film second `t` (looping back to its top, as -stream_loop does). */
export function songTimeAt(song: ReelSong, t: number): number {
  const at = song.startAt + (t - song.at)
  return song.loop && song.duration && at >= song.duration ? (at - song.duration) % song.duration : at
}

/** The single `music` of older projects as a song track; browser-only files (never renderable) are dropped. */
export function migrateSongs(project: Partial<ReelProject>): ReelSong[] {
  if (Array.isArray(project.songs)) return project.songs
  const m = project.music
  if (!m || m.kind !== 'youtube' || !m.videoId) return []
  return [{
    id: clipId(),
    audioId: m.videoId,
    title: m.title,
    url: m.url,
    duration: m.duration,
    at: 0,
    startAt: m.startAt,
    length: null,
    volume: m.volume,
    fadeIn: m.fadeInSeconds,
    fadeOut: m.fadeOutSeconds,
    loop: m.loop,
  }]
}

/** Reads a `.clip` (or older `.reel`) file back, filling in anything a older version lacked. */
export function parseProject(raw: string): ReelProject {
  const parsed = JSON.parse(raw) as Partial<ReelProject>
  const base = emptyProject()
  return {
    ...base,
    ...parsed,
    scoreboard: { ...base.scoreboard, ...parsed.scoreboard },
    version: 1,
    music: { ...base.music, ...(parsed.music ?? {}) },
    songs: migrateSongs(parsed),
    details: {
      portrait: { ...base.details.portrait, ...parsed.details?.portrait },
      landscape: { ...base.details.landscape, ...parsed.details?.landscape },
    },
    output: { ...base.output, ...(parsed.output ?? {}) },
    thumbnail: { lines: parsed.thumbnail?.lines ?? base.thumbnail.lines, show: parsed.thumbnail?.show ?? base.thumbnail.show },
    clips: (parsed.clips ?? []).map(({ showLabel: _, ...clip }: Partial<ReelClip> & { showLabel?: unknown }) => makeClip(clip.from ?? 0, clip.to ?? 0, {
      ...clip,
      // Regenerated rather than trusted: two projects merged by hand must not
      // end up with two clips answering to the same id.
      id: clipId(),
    })),
  }
}

/** The name the file is offered under. `Tim & Adrien vs Thomas — clip.clip`. */
export function projectFileName(project: ReelProject, extension: string): string {
  const stem = (project.name || project.matchTitle || 'clip')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .toLowerCase() || 'clip'
  return `${stem}.${extension}`
}

/** The only shape a YouTube id takes. */
const VIDEO_ID = /^[\w-]{11}$/

/**
 * The video id out of anything a person might paste — a watch URL, a share
 * link, an embed, or the id itself.
 *
 * Shared with the server, which validates against exactly this before any id
 * reaches a command line: two parsers would eventually disagree, and the one
 * that mattered would be the lenient one.
 */
export function parseVideoIdLoose(input: string): string | null {
  const raw = input.trim()
  if (VIDEO_ID.test(raw)) return raw
  try {
    const url = new URL(raw)
    const fromQuery = url.searchParams.get('v')
    if (fromQuery && VIDEO_ID.test(fromQuery)) return fromQuery
    const last = url.pathname.split('/').filter(Boolean).pop()
    if (last && VIDEO_ID.test(last)) return last
  }
  catch {
    // Not a URL at all — a bare id was handled above.
  }
  return null
}

import type { Adjust } from './adjust'

/**
 * The Reel — a highlight compilation cut from a tagged match.
 *
 * Everything here is plain data with no browser or database in it, because a
 * project is written to disk as JSON, re-read a week later, sent to the server
 * to be rendered, and exercised in tests. Three consumers, one shape.
 */

/** Colour treatments. Named for what they look like, not for the filter. */
export type GradeId = 'none' | 'punch' | 'mono' | 'warm' | 'cool' | 'faded'

/** How one clip gives way to the next. */
export type TransitionId = 'cut' | 'crossfade' | 'fadeblack' | 'flash'

export interface ReelClip {
  id: string
  /** Seconds into the SOURCE video. Half-open [from, to), like a rally. */
  from: number
  to: number
  /** Unchecked clips stay in the project — dropping one is not deleting it. */
  enabled: boolean
  /** Playback rate. 0.5 is slow motion; the audio is stretched to match. */
  speed: number
  /** Punch-in. 1 is the frame as filmed, 1.4 is 40% closer. */
  zoom: number
  /** Legacy look, before shots took the full filters; new picks reset it to 'none'. */
  grade: GradeId
  /** This shot's filter (the same ones as the Look tab), applied under the film's look. */
  adjust?: Adjust
  /** Seconds the shot's filter takes to come in from the unfiltered picture, and to go back out at its end. 0 = instant. */
  adjustIn?: number
  adjustOut?: number
  /** Overrides the caption built from the match. Empty falls back to it. */
  label: string
  /** The rally this was cut from, or null for a stretch picked by hand. */
  rallyIdx: number | null
  /**
   * Render-time only, filled by the editor from the tagged match: where the
   * scoreboard changes inside this clip (`at` = seconds after `from`, source
   * time) and which picture of `RenderBoards.boards` it shows.
   */
  marks?: { at: number, board: number }[]
  /** Snapshot of what the board read, so a caption survives a re-tag. */
  score: string | null
  setNumber: number | null
}

/**
 * A song on its own track under the film. Several can play; each sits at a
 * film second and plays a stretch of its file from `startAt`, with its own
 * volume and fades. The audio lives on the host as `.reel-cache/music/<audioId>.m4a`.
 */
export interface ReelSong {
  id: string
  /** A YouTube id, or `file-<hash>` for an uploaded file. */
  audioId: string
  title: string
  /** What was pasted (a link), or the file's name. */
  url: string
  /** The file's length. */
  duration: number
  /** Film second the song comes in at. */
  at: number
  /** Second of the song heard at `at`. */
  startAt: number
  /** Seconds it plays; null = until the film (or, not looping, the song) ends. */
  length: number | null
  /** 0–1.5. */
  volume: number
  fadeIn: number
  fadeOut: number
  /** Past its end the song starts over from its top. */
  loop: boolean
}

export type MusicKind = 'none' | 'youtube' | 'file'

export interface ReelMusic {
  kind: MusicKind
  /** What the user pasted. Kept verbatim so the project can re-fetch it. */
  url: string
  /** The 11-character YouTube id, once parsed out of `url`. */
  videoId: string | null
  title: string
  /** Seconds into the song where the reel starts listening. */
  startAt: number
  /** Song length, as reported by the server. 0 until it has been fetched. */
  duration: number
  /** 0–1. The reel's own audio is ducked under this, not replaced by it. */
  volume: number
  fadeInSeconds: number
  fadeOutSeconds: number
  /** Re-fit `startAt` to the loudest window whenever the reel changes length. */
  autoFit: boolean
  /** A song shorter than the reel starts over from its beginning rather than leaving silence. */
  loop: boolean
}

/**
 * The vertical frame (Shorts / Reels / Stories), in the 1080×1920 units of
 * brand/video/short-*.html: the landscape match sits full width in the window,
 * the bands above and below carry the brand and the match.
 */
export const SHORT_FRAME = { width: 1080, height: 1920, windowTop: 560, windowHeight: 608 }
/** The portrait frame's build-in (short-frame.html, mode=in): after the intro, and reversed before the outro. */
export const FRAME_IN_SECONDS = 1.4

/** Portrait = Shorts / Reels / Stories (9:16), landscape = a 16:9 highlights video. */
export type Orientation = 'portrait' | 'landscape'
export const ORIENTATIONS: Orientation[] = ['portrait', 'landscape']

/** The match card in the intro, the result in the outro. */
export interface BookendDetails { intro: boolean, outro: boolean }

/** Off in portrait (the frame carries the match), on in landscape, until changed. */
export const DEFAULT_DETAILS: Record<Orientation, BookendDetails> = {
  portrait: { intro: false, outro: false },
  landscape: { intro: true, outro: true },
}

/**
 * Bookend lengths, as the templates time them (brand/video/*-intro, *-outro):
 * without details the intro is the brand + HIGHLIGHTS only and the outro the end card only.
 */
export function bookendSeconds(orientation: Orientation, details: BookendDetails): { intro: number, outro: number } {
  return {
    intro: details.intro ? (orientation === 'portrait' ? 6.5 : 6) : 3.5,
    // Landscape holds the end card 9.6 s like the match's: YouTube's end screen sits on it.
    outro: orientation === 'landscape' ? (details.outro ? 15 : 10) : (details.outro ? 10 : 5),
  }
}

/** Text for the vertical intro, outro and frame (HyperFrames variables). */
export interface ReelBrand {
  colour: string
  frame: Record<string, string>
  intro: Record<string, string>
  outro: Record<string, string>
}

export interface ReelOutput {
  /** The short side, as "1080p" names it: 1080 → 1080×1920 portrait, 1920×1080 landscape. */
  height: 720 | 1080 | 1440 | 2160
  fps: 30 | 60
  /** 0–1. The match's own sound — squeaks and shuttle — under the music. */
  matchAudio: number
  /** 0–1.5. The intro's and outro's own sound (brand/audio/cues), so it sits under the match instead of over it. */
  brandAudio: number
}

export interface ReelProject {
  /** Bumped when a field changes meaning. Older files are migrated on open. */
  version: 1
  name: string
  matchId: string | null
  videoId: string | null
  /** The fixture, printed on the export panel and in the file name. */
  matchTitle: string
  orientation: Orientation
  /** Per orientation, so switching back finds what was chosen there. */
  details: Record<Orientation, BookendDetails>
  clips: ReelClip[]
  music: ReelMusic
  transition: TransitionId
  /** Seconds of overlap or black between clips. Ignored by a hard cut. */
  transitionSeconds: number
  intro: boolean
  outro: boolean
  /** Opens on black and closes on black, however the clips are joined. */
  fadeEdges: boolean
  output: ReelOutput
  /** The full video's scoreboard on every shot, or on none; per orientation (off portrait, on landscape by default). */
  scoreboard: Record<Orientation, boolean>
  /** The 16:9 thumbnail (template = the match type's): band overrides (null = generated), bands shown. */
  thumbnail: { lines: [string | null, string | null], show: [boolean, boolean] }
  /** The upload description; null = generated. The upload title is `name`. */
  description: string | null
  /**
   * A video edited elsewhere (Instagram Edits…) and imported: the shots are cut
   * from it instead of the match video, and the film is branded around it.
   * Null / missing = the match. `id` names `.reel-cache/import/<id>.mp4`.
   */
  imported?: { id: string, name: string, duration: number } | null
  /** The music, one track per song (older projects carried a single `music`: migrated by migrateSongs). */
  songs?: ReelSong[]
  /** Picture correction on every shot, over its look (missing in older projects: read through readAdjust). */
  adjust?: Adjust
}

/** A segment as the renderer sees it: source in/out plus its length on screen. */
export interface RenderSegment {
  clip: ReelClip
  /** Length in the finished film — the source span divided by the speed. */
  outSeconds: number
  /** Where it starts in the finished film, transitions accounted for. */
  startsAt: number
}

/**
 * What the host can do for a reel, as reported by `/api/reel/capabilities`.
 *
 * Lives here rather than beside the server code because the editor branches on
 * it constantly — a build that only ever sees this shape through `$fetch` has
 * no way to be told it got it wrong.
 */
export interface ReelCapabilities {
  /** yt-dlp and ffmpeg: the match video can be fetched for scrubbing. */
  download: boolean
  /** ffmpeg: an mp4 can be produced. */
  render: boolean
  cacheDir: string
  cachedSources: string[]
  cachedBytes: number
}

/** A track as the server measured it: its loudness, a quarter-second at a time. */
export interface ReelTrack {
  videoId: string
  title: string
  duration: number
  /** Seconds between two readings in `peaks`. */
  interval: number
  peaks: number[]
}

export type JobState = 'running' | 'done' | 'error'

export interface ReelJob {
  id: string
  kind: 'source' | 'music' | 'render' | 'publish' | 'upload' | 'studio'
  state: JobState
  progress: number | null
  message: string
  error: string | null
  result: Record<string, unknown> | null
  paused?: boolean
}

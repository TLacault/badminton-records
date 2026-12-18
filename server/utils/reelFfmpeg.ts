import type { ReelClip, ReelProject, ReelSong } from '~~/shared/reel'
import { activeClips, FRAME_IN_SECONDS, joins, outSeconds, SHORT_FRAME, showsScoreboard, songSpan } from '~~/shared/reel'

/**
 * The render, as an argv.
 *
 * Kept pure and away from the process that runs it, because an ffmpeg
 * invocation is the least debuggable thing in this repository: a filter graph
 * is either exactly right or it fails eighty frames in with a message about a
 * pad. Built here, asserted in reelFfmpeg.test.ts, and only then handed to a
 * child process.
 */

export interface MediaFacts {
  path: string
  duration: number
  hasAudio: boolean
  /** PQ or HLG video (a phone's HDR, kept by YouTube): tone-mapped before anything else. */
  hdr?: boolean
}

/**
 * HDR (BT.2020, PQ/HLG) to the BT.709 SDR every render writes. Without it the
 * picture comes out grey and flat. Hable at a 203-nit reference white matches
 * what YouTube shows for the same upload.
 */
export const HDR_TO_SDR = 'zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p'

export const isHdr = (transfer?: string) => transfer === 'smpte2084' || transfer === 'arib-std-b67'

export interface RenderInputs {
  project: ReelProject
  source: MediaFacts
  /** The song tracks whose files are on this host, each with its file's facts. */
  songs?: { song: ReelSong, facts: MediaFacts }[]
  intro: MediaFacts | null
  outro: MediaFacts | null
  /** The vertical frame (mp4 loop, 1080×1920) the clips sit in; null = black bands. */
  frame?: string | null
  /** The frame building in (mp4, FRAME_IN_SECONDS, ends on the loop's first frame): after the intro, and reversed before the outro. */
  frameIn?: string | null
  /**
   * Per active clip, an ffconcat list of the full video's scoreboard PNGs
   * (transparent 1920×1080), each held as long as that score stands; null = none.
   */
  scoreLists?: (string | null)[]
  /** The look's ffmpeg chain (server/utils/look.ts lookFilter), '' = none. */
  look?: string
  /** Each shot's own filter chain, by clip id, applied before the film's look. */
  clipLooks?: Record<string, string>
  outputPath: string
}

/** One ffmpeg run; `seconds` is the length it writes, so progress can be weighed across runs. */
export interface RenderStep {
  args: string[]
  seconds: number
}

/**
 * Pieces first (intro, each clip, outro: one ffmpeg each, into temp files),
 * then one join that adds the music and encodes the film. A single graph ran
 * every clip's branch at once: nine 2160 portrait clips took 10.6 GB and the
 * OOM killer ended the render. One clip at a time costs one clip's memory.
 */
export interface RenderPlan {
  steps: RenderStep[]
  /** Text files the steps read (the join's ffconcat list): written before the first step. */
  files: { path: string, content: string }[]
  /** The piece files, deleted once the join is done or has failed. */
  temps: string[]
  /** Length of the finished film, so progress can be a percentage. */
  duration: number
}

/** Pieces are re-encoded once more by the join, so they are kept near lossless. */
// No B-frames: the join cuts each piece at an outpoint, and a dropped packet must never be a reference.
const PIECE_CODEC = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-bf', '0', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2']

const GRADE_FILTERS: Record<string, string> = {
  none: '',
  punch: 'eq=contrast=1.12:saturation=1.3:gamma=0.98',
  mono: 'hue=s=0,eq=contrast=1.18:gamma=1.02',
  warm: 'colorbalance=rs=0.08:gs=0.02:bs=-0.07,eq=saturation=1.08',
  cool: 'colorbalance=rs=-0.07:gs=0:bs=0.1,eq=saturation=1.04',
  faded: 'eq=contrast=0.88:brightness=0.04:saturation=0.72,vignette=PI/5',
}

const XFADE: Record<string, string> = {
  crossfade: 'fade',
  fadeblack: 'fadeblack',
  flash: 'fadewhite',
}

/** atempo only stretches between 0.5x and 2x, so a bigger change is chained. */
export function atempoChain(speed: number): string[] {
  const steps: string[] = []
  let remaining = speed
  while (remaining < 0.5) {
    steps.push('atempo=0.5')
    remaining /= 0.5
  }
  while (remaining > 2) {
    steps.push('atempo=2')
    remaining /= 2
  }
  if (Math.abs(remaining - 1) > 0.001) steps.push(`atempo=${round(remaining)}`)
  return steps
}

function round(value: number): string {
  return String(Math.round(value * 1000) / 1000)
}

/**
 * One clip's video chain: speed, punch-in, grade, then the frame it has to be
 * to sit next to every other clip.
 *
 * The normalising tail is not optional. A concat or an xfade refuses streams
 * that disagree about size, pixel format, aspect or frame rate — and the intro
 * mp4 comes from somewhere else entirely, so they always do disagree.
 */
function videoChain(
  clip: ReelClip,
  project: ReelProject,
  width: number,
  height: number,
  hdr = false,
  look = '',
  clipLook = '',
): string {
  const steps: string[] = ['setpts=PTS-STARTPTS']
  if (hdr) steps.push(HDR_TO_SDR)

  if (clip.speed !== 1) steps.push(`setpts=${round(1 / clip.speed)}*PTS`)
  if (clip.zoom > 1.001) {
    // Cropped before the scale, so the punch-in costs less work rather than
    // more: everything after this is operating on fewer pixels.
    steps.push(`crop=iw/${round(clip.zoom)}:ih/${round(clip.zoom)}`)
  }

  const grade = GRADE_FILTERS[clip.grade]
  if (grade) steps.push(grade)
  if (clipLook) {
    const d = outSeconds(clip)
    const fadeIn = Math.min(clip.adjustIn ?? 0, d)
    const fadeOut = Math.min(clip.adjustOut ?? 0, d)
    if (fadeIn > 0 || fadeOut > 0) {
      // The filtered copy laid over the plain one, its alpha faded: the filter comes in from / goes back to the unfiltered picture.
      const id = clip.id.replace(/\W/g, '')
      const fades = [
        fadeIn > 0 && `fade=t=in:st=0:d=${round(fadeIn)}:alpha=1`,
        fadeOut > 0 && `fade=t=out:st=${round(d - fadeOut)}:d=${round(fadeOut)}:alpha=1`,
      ].filter(Boolean).join(',')
      steps.push(`split[o${id}][f${id}];[f${id}]${clipLook},format=yuva420p,${fades}[g${id}];[o${id}][g${id}]overlay=format=auto`)
    }
    else steps.push(clipLook)
  }
  if (look) steps.push(look)

  steps.push(
    `scale=${width}:${height}:force_original_aspect_ratio=increase`,
    `crop=${width}:${height}`,
    'setsar=1',
    `fps=${project.output.fps}`,
    'format=yuv420p',
  )

  return steps.join(',')
}

/** One clip's audio chain: the same speed change, applied to time not pitch. */
function audioChain(clip: ReelClip, project: ReelProject): string {
  const steps = ['asetpts=PTS-STARTPTS', 'aresample=48000']
  if (clip.speed !== 1) steps.push(...atempoChain(clip.speed))
  steps.push(`volume=${round(project.output.matchAudio)}`)
  return steps.join(',')
}

/** A bookend is normalised too, but never graded or sped up. */
function bookendChain(project: ReelProject, width: number, height: number): string {
  return [
    'setpts=PTS-STARTPTS',
    `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black`,
    'setsar=1',
    `fps=${project.output.fps}`,
    'format=yuv420p',
  ].join(',')
}

export function buildRenderPlan(inputs: RenderInputs): RenderPlan {
  const { project, source, intro, outro, outputPath } = inputs
  const frame = inputs.frame ?? null
  const clips = activeClips(project)
  if (!clips.length) throw new Error('Nothing to render: the reel has no clips')

  // `output.height` is the short side. Portrait: the landscape clip is cut to
  // the window, full width, and laid over the frame at its place. Landscape:
  // the clip is the whole picture.
  const even = (x: number) => Math.round(x / 2) * 2
  const portrait = project.orientation !== 'landscape'
  const width = portrait ? project.output.height : even((project.output.height * 16) / 9)
  const height = portrait ? even((width * SHORT_FRAME.height) / SHORT_FRAME.width) : project.output.height
  const windowHeight = portrait ? even((width * SHORT_FRAME.windowHeight) / SHORT_FRAME.width) : height
  const windowTop = portrait ? even((width * SHORT_FRAME.windowTop) / SHORT_FRAME.width) : 0
  const transition = { transition: project.transition, transitionSeconds: Math.max(0.05, project.transitionSeconds) }
  // Each join's overlap, in piece order (intro, clips, outro): the transition, capped at half of either piece.
  const overlaps = joins([
    ...(intro && project.intro ? [{ seconds: intro.duration }] : []),
    ...clips.map(clip => ({ seconds: outSeconds(clip), clip })),
    ...(outro && project.outro ? [{ seconds: outro.duration }] : []),
  ], transition)

  let args: string[] = []
  let filters: string[] = []
  let index = 0
  const steps: RenderStep[] = []

  /** Every piece to be joined, in order: its streams in the join and the length it contributes. */
  const pieces: { video: string, audio: string, seconds: number, path: string }[] = []

  function begin() {
    args = ['-hide_banner', '-nostdin', '-y']
    filters = []
    index = 0
  }

  /**
   * Closes the piece being built into its own ffmpeg run. With a transition,
   * the piece opens on the last `overlap` seconds of the one before (already
   * on disk) faded into its own start, and the join drops that tail from the
   * piece before: every transition is two short inputs, never the whole reel.
   */
  function end(video: string, audio: string, seconds: number) {
    const before = pieces.at(-1)
    const overlap = before ? overlaps[pieces.length - 1]! : 0
    if (before && overlap > 0) {
      args.push('-ss', round(before.seconds - overlap), '-i', before.path)
      const tail = index++
      filters.push(
        `[${tail}:v]setpts=PTS-STARTPTS,fps=${project.output.fps},format=yuv420p[tv]`,
        `[tv][${video}]xfade=transition=${XFADE[project.transition] ?? 'fade'}:duration=${round(overlap)}:offset=0[xv]`,
        `[${tail}:a]asetpts=PTS-STARTPTS,aresample=48000[ta]`,
        `[ta][${audio}]acrossfade=d=${round(overlap)}:c1=tri:c2=tri[xa]`,
      )
      video = 'xv'
      audio = 'xa'
    }
    // 10 ms audio packets: the join cuts each piece at a packet boundary, and a
    // filter can hand over its whole output as one packet (a 0.4 s shot eaten by
    // a 0.4 s crossfade kept all its sound past a 1 ms outpoint: the rest of the
    // film played 0.4 s late).
    filters.push(`[${audio}]asetnsamples=n=480:p=0[pa]`)
    audio = 'pa'
    const path = `${outputPath}.piece${pieces.length}.mkv`
    args.push(
      '-filter_complex', filters.join(';'),
      '-map', `[${video}]`,
      '-map', `[${audio}]`,
      ...PIECE_CODEC,
      '-r', String(project.output.fps),
      '-t', round(seconds),
      '-progress', 'pipe:1',
      '-nostats',
      path,
    )
    steps.push({ args, seconds })
    pieces.push({ video: `${pieces.length}:v`, audio: `${pieces.length}:a`, seconds, path })
  }

  function silence(seconds: number, label: string) {
    // A bookend cut without sound still needs an audio stream, or concat sees
    // one piece with two pads and the rest with one, and refuses the lot.
    filters.push(
      `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${round(seconds)},asetpts=PTS-STARTPTS[${label}]`,
    )
  }

  if (intro && project.intro) {
    begin()
    args.push('-i', intro.path)
    const at = index++
    filters.push(`[${at}:v]${bookendChain(project, width, height)}[iv]`)
    if (intro.hasAudio) filters.push(`[${at}:a]asetpts=PTS-STARTPTS,aresample=48000,volume=${round(project.output.brandAudio ?? 1)}[ia]`)
    else silence(intro.duration, 'ia')
    end('iv', 'ia', intro.duration)
  }

  clips.forEach((clip, i) => {
    begin()
    // -ss before -i seeks by index rather than by decoding up to the point,
    // which is the difference between a clip opening instantly and ffmpeg
    // chewing through forty minutes of match for every one of twenty clips.
    args.push('-ss', round(clip.from), '-to', round(clip.to), '-i', source.path)
    const at = index++
    // Landscape: the clip is the whole picture already, nothing to sit in.
    const out = `${portrait ? 'w' : 'v'}${i}`
    const list = showsScoreboard(project) ? inputs.scoreLists?.[i] : null
    if (list) {
      // The scoreboard sits on the match picture, after the punch-in and the
      // grade, so it stays the size and colour it is in the full video.
      args.push('-f', 'concat', '-safe', '0', '-i', list)
      const sb = index++
      filters.push(
        `[${at}:v]${videoChain(clip, project, width, windowHeight, source.hdr, inputs.look, inputs.clipLooks?.[clip.id])}[c${i}]`,
        `[${sb}:v]scale=${width}:${windowHeight},format=rgba[s${i}]`,
        `[c${i}][s${i}]overlay=0:0:eof_action=repeat,format=yuv420p[${out}]`,
      )
    }
    else filters.push(`[${at}:v]${videoChain(clip, project, width, windowHeight, source.hdr, inputs.look, inputs.clipLooks?.[clip.id])}[${out}]`)
    if (portrait && frame) {
      // One looped input per clip, cut to its length: a single split frame
      // would buffer every picture until the last clip asks for it.
      args.push('-stream_loop', '-1', '-t', round(outSeconds(clip)), '-i', frame)
      const f = index++
      const norm = `scale=${width}:${height},setsar=1,fps=${project.output.fps},format=yuv420p`
      filters.push(`[${f}:v]${norm}[f${i}]`)
      let base = `f${i}`
      const frameIn = inputs.frameIn ?? null
      // The bands come in on the first clip and go out on the last, so the
      // joins with the intro and outro are a movement, not a cut.
      if (frameIn && i === 0) {
        args.push('-i', frameIn)
        const fi = index++
        filters.push(`[${fi}:v]${norm}[fin${i}]`, `[${base}][fin${i}]overlay=0:0:eof_action=pass[fa${i}]`)
        base = `fa${i}`
      }
      if (frameIn && i === clips.length - 1) {
        args.push('-i', frameIn)
        const fo = index++
        const start = Math.max(0, outSeconds(clip) - FRAME_IN_SECONDS)
        filters.push(`[${fo}:v]reverse,${norm},setpts=PTS-STARTPTS+${round(start)}/TB[fout${i}]`, `[${base}][fout${i}]overlay=0:0:eof_action=pass[fb${i}]`)
        base = `fb${i}`
      }
      // The match plays in the window from the first frame: the bands build around it.
      const picture = `w${i}`
      filters.push(`[${base}][${picture}]overlay=0:${windowTop}:shortest=1,fps=${project.output.fps},format=yuv420p[v${i}]`)
    }
    else if (portrait) {
      filters.push(`[w${i}]pad=${width}:${height}:0:${windowTop}:color=black[v${i}]`)
    }
    if (source.hasAudio) filters.push(`[${at}:a]${audioChain(clip, project)}[a${i}]`)
    else silence(outSeconds(clip), `a${i}`)
    end(`v${i}`, `a${i}`, outSeconds(clip))
  })

  if (outro && project.outro) {
    begin()
    args.push('-i', outro.path)
    const at = index++
    filters.push(`[${at}:v]${bookendChain(project, width, height)}[ov]`)
    if (outro.hasAudio) filters.push(`[${at}:a]asetpts=PTS-STARTPTS,aresample=48000,volume=${round(project.output.brandAudio ?? 1)}[oa]`)
    else silence(outro.duration, 'oa')
    end('ov', 'oa', outro.duration)
  }

  // The join reads the pieces one after another (concat demuxer: one input,
  // one decoder), each cut where the next one's transition took over.
  const list = `${outputPath}.pieces.ffconcat`
  const lines = ['ffconcat version 1.0']
  pieces.forEach((piece, i) => {
    lines.push(`file '${piece.path.replace(/'/g, `'\\''`)}'`)
    if (i < pieces.length - 1 && overlaps[i]! > 0) lines.push(`outpoint ${round(piece.seconds - overlaps[i]!)}`)
  })
  begin()
  args.push('-f', 'concat', '-safe', '0', '-i', list)
  index = 1
  let videoLabel = '0:v'
  let audioLabel = '0:a'
  const running = pieces.reduce((total, p) => total + p.seconds, 0) - overlaps.reduce((a, b) => a + b, 0)

  const duration = running

  // Each song on its own input: from its `startAt`, cut to its span, faded,
  // set to its volume and delayed to the film second it comes in at.
  const mixed: string[] = []
  for (const { song, facts } of inputs.songs ?? []) {
    const { from, to } = songSpan(song, duration)
    const length = to - from
    if (length <= 0.05) continue
    // Too short for its span: the file starts over from its top (-stream_loop).
    const loops = song.loop && facts.duration - song.startAt < length
    args.push(...(loops ? ['-stream_loop', '-1'] : []), '-ss', round(song.startAt), '-i', facts.path)
    const at = index++
    const delay = Math.round(from * 1000)
    const label = `m${mixed.length}`
    filters.push(
      `[${at}:a]atrim=0:${round(length)},asetpts=PTS-STARTPTS,aresample=48000`
      + (song.fadeIn > 0 ? `,afade=t=in:st=0:d=${round(song.fadeIn)}` : '')
      + (song.fadeOut > 0 ? `,afade=t=out:st=${round(Math.max(0, length - song.fadeOut))}:d=${round(song.fadeOut)}` : '')
      + `,volume=${round(song.volume)}`
      + (delay ? `,adelay=${delay}|${delay}` : '')
      + `[${label}]`,
    )
    mixed.push(label)
  }
  if (mixed.length) {
    filters.push(`[${audioLabel}]${mixed.map(m => `[${m}]`).join('')}amix=inputs=${mixed.length + 1}:duration=first:dropout_transition=0:normalize=0[amixed]`)
    audioLabel = 'amixed'
  }

  if (project.fadeEdges) {
    filters.push(
      `[${videoLabel}]fade=t=in:st=0:d=0.5,fade=t=out:st=${round(Math.max(0, duration - 0.8))}:d=0.8[vout]`,
      `[${audioLabel}]afade=t=out:st=${round(Math.max(0, duration - 0.6))}:d=0.6[aout]`,
    )
    videoLabel = 'vout'
    audioLabel = 'aout'
  }

  // A lone piece with no music and no edge fades has no graph: its streams map straight.
  const map = (label: string) => label.includes(':') ? label : `[${label}]`
  args.push(
    ...(filters.length ? ['-filter_complex', filters.join(';')] : []),
    '-map', map(videoLabel),
    '-map', map(audioLabel),
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '20',
    '-profile:v', 'high',
    '-pix_fmt', 'yuv420p',
    '-r', String(project.output.fps),
    '-c:a', 'aac',
    '-b:a', '192k',
    '-ac', '2',
    '-movflags', '+faststart',
    // Belt and braces: a filter graph that runs a frame long must not add a
    // frame to a file whose length the caller has already been told.
    '-t', round(duration),
    '-progress', 'pipe:1',
    '-nostats',
    outputPath,
  )

  steps.push({ args, seconds: duration })

  return { steps, files: [{ path: list, content: `${lines.join('\n')}\n` }], temps: [...pieces.map(p => p.path), list], duration }
}

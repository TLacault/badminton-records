import type { BoardState, RenderRequest } from '~~/shared/publish'
import type { BookendDetails, Orientation, ReelBrand } from '~~/shared/reel'
import { bookendSeconds, FRAME_IN_SECONDS } from '~~/shared/reel'
import type { SourceFacts } from './publishFfmpeg'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { FAMILIES, INTRO_SECONDS, OUTRO_SECONDS } from '~~/shared/publish'
import type { BoardFrames } from './publishFfmpeg'
import { bodyArgs, bodyWindows, boardStills, introArgs, joinArgs, outputFrame, outroArgs, piecesList, SB_FPS, segmentsIn, stillsIn, stillsList } from './publishFfmpeg'
import { CACHE_DIR, exists, run } from './reel'
import { lookFilter } from './look'
import { HDR_TO_SDR, isHdr } from './reelFfmpeg'

const exec = promisify(execFile)

/**
 * The channel render: HyperFrames draws the branded pieces (intro, stings,
 * outro overlay, scoreboard stills), ffmpeg cuts the match and joins it all.
 * Local only, like /clip: it needs ffmpeg and a headless Chrome.
 */

export const PUBLISH_DIR = join(CACHE_DIR, 'publish')
export const HF_CACHE = join(CACHE_DIR, 'hyperframes')
const BRAND_DIR = join(process.cwd(), 'brand')
const VIDEO_DIR = join(BRAND_DIR, 'video')
const AUDIO_DIR = join(BRAND_DIR, 'audio')
const HF_BIN = join(process.cwd(), 'node_modules', '.bin', 'hyperframes')

export const publishDir = (matchId: string) => join(PUBLISH_DIR, matchId)

export async function hasHyperframes(): Promise<boolean> {
  return exists(HF_BIN)
}

/** Width, height and frame rate as well as what reel.ts probes. */
export async function sourceFacts(path: string): Promise<SourceFacts> {
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path], { maxBuffer: 8 << 20 })
  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string }
    streams?: { codec_type?: string, width?: number, height?: number, r_frame_rate?: string, color_transfer?: string }[]
  }
  const video = parsed.streams?.find(s => s.codec_type === 'video')
  if (!video?.width || !video.height) throw new Error('The source has no video stream')
  const fps = video.r_frame_rate && /^\d+\/\d+$/.test(video.r_frame_rate) && !video.r_frame_rate.startsWith('0/') ? video.r_frame_rate : '30/1'
  return {
    path,
    width: video.width,
    height: video.height,
    fps,
    duration: Number(parsed.format?.duration ?? 0) || 0,
    hasAudio: (parsed.streams ?? []).some(s => s.codec_type === 'audio'),
    hdr: isHdr(video.color_transfer),
  }
}

type Report = (progress: number | null, message?: string) => void

/**
 * One HyperFrames render, cached by composition + variables + format: the
 * intro of a match re-renders only when its card text changes.
 */
async function hyperframes(
  composition: 'intro' | 'outro' | 'transition' | 'scoreboard' | 'short-intro' | 'short-outro' | 'short-frame' | 'wide-outro',
  variables: Record<string, string>,
  format: 'mp4' | 'mov' | 'png-sequence',
  report: Report,
  // 60 fps: the 3D logo spins fast, and at 30 (or the board's old 15) it stepped visibly on a 60 fps film.
  extra: string[] = ['--fps', '60'],
  /** Overrides the composition's length (the scoreboard: one slot per score change). */
  seconds?: number,
): Promise<string> {
  // The family kit (background, logo) follows the colour, which every caller already sends.
  if (variables.colour && !variables.family) {
    variables = { ...variables, family: Object.values(FAMILIES).find(f => f.colour === variables.colour)?.id ?? 'tournois' }
  }
  // The template's own text is in the key: editing brand/video/*.html redraws instead of serving the old cut.
  let template = await readFile(join(VIDEO_DIR, `${composition}.html`), 'utf8')
  if (seconds) template = template.replace(/(data-composition-id="[^"]+" data-start="0" data-duration=")[\d.]+/, `$1${seconds}`)
  // …and the 3D logo every template draws: editing it redraws them too.
  const logo = await readFile(join(VIDEO_DIR, 'assets', '3d', 'logo.js'), 'utf8')
  const key = createHash('sha1').update(JSON.stringify([composition, template, logo, variables, format, extra, 2])).digest('hex').slice(0, 16)
  const ext = format === 'png-sequence' ? '' : `.${format}`
  const out = join(HF_CACHE, `${composition}-${key}${ext}`)
  if (await exists(out)) return out

  await mkdir(HF_CACHE, { recursive: true })
  const varsFile = join(HF_CACHE, `${composition}-${key}.json`)
  await writeFile(varsFile, JSON.stringify(variables))
  const partial = `${out}.part${ext}`
  await rm(partial, { recursive: true, force: true })
  report(null, `Drawing the ${composition}`)
  // A resized composition renders from a copy beside the original (its assets/ resolve the same).
  const file = seconds ? `.render-${composition}-${key}.html` : `${composition}.html`
  if (seconds) await writeFile(join(VIDEO_DIR, file), template)
  await run(HF_BIN, [
    'render', VIDEO_DIR,
    '-c', file,
    '--format', format,
    '--variables-file', varsFile,
    '-q', 'delivery',
    '--quiet',
    ...extra,
    '-o', partial,
  ], () => {}).finally(() => (seconds ? rm(join(VIDEO_DIR, file), { force: true }) : undefined))
  await rename(partial, out)
  return out
}

/** Browser text → HyperFrames variables: at most 20 plain one-line strings. */
export function sanitiseVars(v: unknown): Record<string, string> | null {
  const text = (x: unknown, max = 160) => String(x ?? '').replace(/[\r\n\t]/g, ' ').slice(0, max)
  return v && typeof v === 'object'
    ? Object.fromEntries(Object.entries(v as Record<string, unknown>).slice(0, 20).map(([k, x]) => [text(k, 20), text(x)]))
    : null
}

export function sanitiseBrand(raw: Partial<ReelBrand> | null | undefined): ReelBrand | null {
  if (!raw) return null
  return {
    colour: /^#[0-9a-f]{6}$/i.test(String(raw.colour)) ? String(raw.colour) : '#cb2543',
    frame: sanitiseVars(raw.frame) ?? {},
    intro: sanitiseVars(raw.intro) ?? {},
    outro: sanitiseVars(raw.outro) ?? {},
  }
}

/**
 * A drawn bookend cut to `seconds`: the templates run to their longest timing
 * and finish early when a part is switched off, so the short cut is the head.
 */
async function cut(path: string, seconds: number, cue?: string): Promise<string> {
  // The cue's bytes are in the name: a re-made sound re-cuts instead of serving the old one.
  const sound = cue && await exists(cue) ? cue : null
  const tag = sound ? `-s${createHash('sha1').update(await readFile(sound)).digest('hex').slice(0, 8)}` : ''
  const out = path.replace(/\.mp4$/, `-t${Math.round(seconds * 10)}${tag}.mp4`)
  if (await exists(out)) return out
  const audio = sound ? ['-i', sound, '-map', '0:v', '-map', '1:a', '-af', 'apad', '-c:a', 'aac', '-b:a', '256k'] : ['-an']
  await run('ffmpeg', ['-hide_banner', '-nostdin', '-y', '-i', path, ...audio, '-t', String(seconds), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p', `${out}.part.mp4`], () => {})
  await rename(`${out}.part.mp4`, out)
  return out
}

/**
 * A clip's branding for one match: portrait gets the still behind the clips and
 * the brand + HIGHLIGHTS intro (short-*), landscape the YouTube intro with
 * HIGHLIGHTS on its brand beat and wide-outro (the clip fills the picture, so
 * no still). `details` adds the match card to the intro and the result to the
 * outro. Each piece is cached on its text, so only the first call draws anything.
 * Returns file names in HF_CACHE (no extension).
 */
export async function reelBrand(brand: ReelBrand, orientation: Orientation, details: BookendDetails, report: Report = () => {}) {
  const name = (path: string | null) => path && path.slice(HF_CACHE.length + 1).replace(/\.(mp4|png)$/, '')
  const seconds = bookendSeconds(orientation, details)
  const flag = (on: boolean) => (on ? '1' : '0')
  const portrait = orientation === 'portrait'
  // Each bookend's sound (brand/audio/cues, made by brand/audio/design/cues.py), timed to its picture.
  const cue = (part: 'intro' | 'outro', on: boolean) => join(AUDIO_DIR, 'cues', `${portrait ? 'short' : 'highlights'}-${part}${on ? '' : '-short'}.wav`)
  const intro = await cut(await hyperframes(portrait ? 'short-intro' : 'intro', { ...brand.intro, highlights: 'HIGHLIGHTS', details: flag(details.intro), colour: brand.colour }, 'mp4', report), seconds.intro, cue('intro', details.intro))
  const outro = await cut(await hyperframes(portrait ? 'short-outro' : 'wide-outro', { ...brand.outro, details: flag(details.outro), colour: brand.colour }, 'mp4', report), seconds.outro, cue('outro', details.outro))
  if (!portrait) return { frame: null, intro: name(intro)!, outro: name(outro)!, paths: { frame: null, frameIn: null, intro, outro } }

  // The frame behind the clips: an 8 s loop of slow ambient motion, and the
  // bands building in (played after the intro, and backwards before the outro).
  const frame = await hyperframes('short-frame', { ...brand.frame, mode: 'ambient', colour: brand.colour }, 'mp4', report)
  const frameIn = await cut(await hyperframes('short-frame', { ...brand.frame, mode: 'in', colour: brand.colour }, 'mp4', report), FRAME_IN_SECONDS)
  return { frame: name(frame)!, intro: name(intro)!, outro: name(outro)!, paths: { frame, frameIn, intro, outro } }
}

/** brand/video/scoreboard.html: one SLOT per score change, drawn at SB_FPS; a change settles within the slot. */
const SB_SLOT = 0.6

/**
 * The scoreboard as transparent 1920×1080 PNGs (cached on its text), one entry per
 * score change: the frames of the change (none when `before` is null) and the settled board to hold.
 */
export async function scoreboardFrames(
  vars: { colour: string, s1: string, s2: string, r1: string, r2: string, corner?: string },
  seq: [BoardState, BoardState | null][],
  report: Report = () => {},
): Promise<BoardFrames[]> {
  const list = seq.slice(0, 400)
  if (!list.length) return []
  const dir = await hyperframes('scoreboard', { corner: 'tl', ...vars, seq: JSON.stringify(list) }, 'png-sequence', report, ['--fps', String(SB_FPS)], Math.round(list.length * SB_SLOT * 10) / 10)
  const frames = (await readdir(dir)).filter(f => f.endsWith('.png')).sort()
  const per = Math.round(SB_SLOT * SB_FPS)
  const at = (k: number) => join(dir, frames[Math.min(k, frames.length - 1)]!)
  return list.map(([, before], i) => ({
    change: before ? Array.from({ length: per - 1 }, (_, k) => at(i * per + k)) : [],
    hold: at(i * per + per - 1),
  }))
}


const optional = async (path: string) => (await exists(path) ? path : null)

/** Runs a render request end to end and writes the upload kit. Returns the kit's paths. */
export async function renderPublish(req: RenderRequest, source: SourceFacts, report: Report) {
  const dir = publishDir(req.matchId)
  const work = join(dir, 'work')
  await mkdir(work, { recursive: true })
  const enc = { draft: req.draft }
  const frame = outputFrame(source, req.crop, req.draft ? Math.min(req.outputHeight ?? 720, 720) : req.outputHeight)
  // The stings' sound, each laid at its sting (brand/audio/design/cues.py, the Fire kit).
  const whoosh = join(AUDIO_DIR, 'cues', 'yt-set-card.wav')
  // HDR first: the correction is judged on the SDR picture.
  const adjust = [source.hdr && HDR_TO_SDR, await lookFilter(req.adjust)].filter(Boolean).join(',')
  const pieces: string[] = []
  const { plan } = req

  // --- scoreboard: each score change animates in, then holds, from body time
  let stills: { path: string, from: number }[] = []
  const scores = plan.scores.filter(s => plan.boards[s.board]).slice(0, 400)
  if (scores.length) {
    const board = (i: number) => plan.boards[scores[i]!.board]!
    // A change follows the board just before it; after a cut it simply appears.
    const frames = await scoreboardFrames(
      { colour: req.colour, s1: req.sides[0], s2: req.sides[1], r1: req.ranks?.[0] ?? '', r2: req.ranks?.[1] ?? '', corner: req.corner },
      scores.map((s, i) => [board(i), i && Math.abs(scores[i - 1]!.to - s.from) < 1e-3 ? board(i - 1) : null]),
      report,
    )
    stills = scores.flatMap((s, i) => {
      let at = s.from
      return boardStills(frames[i]!, (scores[i + 1]?.from ?? s.to) - s.from).map(x => ({ path: x.path, from: (at += x.seconds) - x.seconds }))
    })
  }

  // --- stings
  const transitions: { path: string, at: number }[] = []
  for (const t of plan.transitions) {
    const path = await hyperframes('transition', {
      colour: req.colour,
      kind: t.kind,
      title: t.title,
      score: t.score,
      names: `${req.sides[0]} · ${req.sides[1]}`,
    }, 'mov', report)
    transitions.push({ path, at: t.at })
  }

  // --- intro
  if (req.intro) {
    const video = await hyperframes('intro', { ...req.intro, colour: req.colour }, 'mp4', report)
    const out = join(work, 'intro.mp4')
    report(null, 'Encoding the intro')
    await run('ffmpeg', introArgs({ video, sting: join(AUDIO_DIR, 'cues', 'yt-intro.wav'), music: await optional(join(AUDIO_DIR, 'intro-music.mp3')), seconds: INTRO_SECONDS, frame, enc, out }), () => {})
    pieces.push(out)
  }

  // --- the match, in pieces named by what they hold: a piece already on disk
  // (a render stopped by a crash, the same edit again) is not encoded twice.
  const hash = (x: unknown) => createHash('sha1').update(JSON.stringify(x)).digest('hex').slice(0, 16)
  const body = []
  for (const w of bodyWindows(plan.bodyDuration, transitions.map(t => t.at), frame.fps)) {
    let scoreList: string | null = null
    if (stills.length) {
      const list = stillsList(stillsIn(stills, w))
      scoreList = join(work, `scores-${hash(list)}.ffconcat`)
      await writeFile(scoreList, list)
    }
    const args = bodyArgs({
      source,
      segments: segmentsIn(plan.segments, w),
      crop: req.crop,
      adjust,
      frame,
      scoreList,
      transitions: transitions.filter(t => t.at >= w.from && t.at < w.to).map(t => ({ path: t.path, at: t.at - w.from })),
      whoosh,
      enc,
      out: '',
    })
    body.push({ w, args, out: join(work, `body-${hash([args, source.duration])}.mp4`) })
  }
  // Pieces of an older edit go (each is gigabytes at 4K).
  const keep = new Set(body.map(b => b.out))
  for (const f of await readdir(work)) {
    if (/^body.*\.mp4$/.test(f) && !keep.has(join(work, f))) await rm(join(work, f), { force: true })
  }
  for (const [i, b] of body.entries()) {
    const label = `Cutting the match · piece ${i + 1}/${body.length}`
    const before = b.w.from / (plan.bodyDuration || 1)
    const share = (b.w.to - b.w.from) / (plan.bodyDuration || 1)
    if (await exists(b.out)) {
      report(0.95 * (before + share), `${label} · already done`)
      continue
    }
    const part = b.out.replace(/\.mp4$/, '.part.mp4')
    await run('ffmpeg', [...b.args.slice(0, -1), part], (p) => report(0.95 * (before + share * (p ?? 0)), label), b.w.to - b.w.from)
    await rename(part, b.out)
  }
  pieces.push(...body.map(b => b.out))

  // --- outro
  if (req.outro) {
    const overlay = await hyperframes('outro', { ...req.outro, colour: req.colour }, 'mov', report)
    const out = join(work, 'outro.mp4')
    report(0.96, 'Encoding the outro')
    await run('ffmpeg', outroArgs({
      source,
      clips: plan.outroClips,
      speed: plan.outroSpeed,
      overlay,
      seconds: OUTRO_SECONDS,
      crop: req.crop,
      adjust,
      frame,
      sfx: join(AUDIO_DIR, 'cues', 'yt-outro.wav'),
      music: await optional(join(AUDIO_DIR, 'outro-music.mp3')),
      enc,
      out,
    }), () => {})
    pieces.push(out)
  }

  // --- join + texts
  report(0.98, 'Joining')
  const list = join(work, 'pieces.ffconcat')
  await writeFile(list, piecesList(pieces))
  const video = join(dir, req.draft ? 'video-draft.mp4' : 'video.mp4')
  await run('ffmpeg', joinArgs(list, video), () => {})
  // Joined: the pieces are a second copy of the film.
  await Promise.all(body.map(b => unlink(b.out).catch(() => {})))
  await writeFile(join(dir, 'title.txt'), `${req.title}\n`)
  await writeFile(join(dir, 'description.txt'), `${req.description}\n`)
  return { dir, video, width: frame.width, height: frame.height }
}

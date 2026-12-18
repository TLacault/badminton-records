import type { BoardState } from '~~/shared/publish'
import type { ReelBrand, ReelProject } from '~~/shared/reel'
import { rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { activeClips, emptyProject, GRADES, migrateSongs, ORIENTATIONS, readAdjust, showsScoreboard, TRANSITIONS } from '~~/shared/reel'
import { hasHyperframes, reelBrand, sanitiseBrand, scoreboardFrames } from '../../utils/publish'
import { boardStills, stillsList } from '../../utils/publishFfmpeg'
import {
  capabilities,
  exists,
  importPath,
  musicPath,
  OUT_DIR,
  parseVideoId,
  probe,
  renderName,
  run,
  sourcePath,
  startJob,
} from '../../utils/reel'
import { lookFilter } from '../../utils/look'
import { buildRenderPlan } from '../../utils/reelFfmpeg'

/**
 * Cuts the reel.
 *
 * The project arrives from a browser, so none of it is trusted: every number
 * is clamped to a range the filter graph can survive and every caption is cut
 * back to plain text. Nothing here reaches a shell — ffmpeg is spawned with an
 * argv — but a filtergraph is its own little language, and a caption is the one
 * field a stranger writes into it.
 */

const clamp = (value: unknown, min: number, max: number, fallback: number) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

function sanitise(raw: Partial<ReelProject>): ReelProject {
  const base = emptyProject()
  const clips = (raw.clips ?? []).slice(0, 200).map((clip, i) => ({
    id: `c${i}`,
    from: clamp(clip.from, 0, 86_400, 0),
    to: clamp(clip.to, 0, 86_400, 0),
    enabled: clip.enabled !== false,
    speed: Math.round(clamp(clip.speed, 0.25, 4, 1) * 100) / 100,
    zoom: clamp(clip.zoom, 1, 3, 1),
    grade: GRADES.includes(clip.grade!) ? clip.grade! : 'none',
    adjust: clip.adjust ? readAdjust(clip.adjust) : undefined,
    adjustIn: clamp(clip.adjustIn, 0, 10, 0),
    adjustOut: clamp(clip.adjustOut, 0, 10, 0),
    // Newlines and the filtergraph's own separators never belong in a caption,
    // whatever the person typing them had in mind.
    label: String(clip.label ?? '').replace(/[\r\n;\\]/g, ' ').slice(0, 120),
    rallyIdx: clip.rallyIdx ?? null,
    marks: (Array.isArray(clip.marks) ? clip.marks : []).slice(0, 200).map(m => ({
      at: clamp(m?.at, 0, 86_400, 0),
      board: Math.round(clamp(m?.board, 0, 319, 0)),
    })),
    score: clip.score ? String(clip.score).slice(0, 24) : null,
    setNumber: clip.setNumber ?? null,
  }))

  return {
    ...base,
    name: String(raw.name ?? base.name).slice(0, 120),
    matchId: raw.matchId ?? null,
    videoId: raw.videoId ?? null,
    matchTitle: String(raw.matchTitle ?? '').slice(0, 160),
    orientation: ORIENTATIONS.includes(raw.orientation!) ? raw.orientation! : 'portrait',
    details: Object.fromEntries(ORIENTATIONS.map(o => [o, {
      intro: Boolean(raw.details?.[o]?.intro ?? base.details[o].intro),
      outro: Boolean(raw.details?.[o]?.outro ?? base.details[o].outro),
    }])) as ReelProject['details'],
    clips: clips.filter(c => c.to > c.from),
    music: {
      ...base.music,
      ...raw.music,
      videoId: raw.music?.videoId ?? null,
      startAt: clamp(raw.music?.startAt, 0, 36_000, 0),
      volume: clamp(raw.music?.volume, 0, 2, 0.85),
      fadeInSeconds: clamp(raw.music?.fadeInSeconds, 0, 10, 1.2),
      fadeOutSeconds: clamp(raw.music?.fadeOutSeconds, 0.05, 10, 2),
      loop: raw.music?.loop !== false,
    },
    transition: TRANSITIONS.includes(raw.transition!) ? raw.transition! : 'crossfade',
    transitionSeconds: clamp(raw.transitionSeconds, 0.05, 3, 0.4),
    intro: raw.intro !== false,
    outro: raw.outro !== false,
    fadeEdges: raw.fadeEdges !== false,
    scoreboard: { portrait: raw.scoreboard?.portrait === true, landscape: raw.scoreboard?.landscape !== false },
    output: {
      height: ([720, 1080, 1440, 2160].includes(Number(raw.output?.height)) ? Number(raw.output?.height) : 2160) as 720 | 1080 | 1440 | 2160,
      fps: (Number(raw.output?.fps) === 30 ? 30 : 60) as 30 | 60,
      matchAudio: clamp(raw.output?.matchAudio, 0, 2, 0.35),
      brandAudio: clamp(raw.output?.brandAudio, 0, 1.5, 1),
    },
    adjust: readAdjust(raw.adjust),
    // Ids name files on this host: nothing but the shape our ids take.
    songs: migrateSongs(raw).slice(0, 12).filter(song => /^[\w-]{6,64}$/.test(String(song?.audioId))).map((song, i) => ({
      id: `s${i}`,
      audioId: String(song.audioId),
      title: '',
      url: '',
      duration: clamp(song.duration, 0, 36_000, 0),
      at: clamp(song.at, 0, 86_400, 0),
      startAt: clamp(song.startAt, 0, 36_000, 0),
      length: song.length === null || song.length === undefined ? null : clamp(song.length, 0.05, 86_400, 1),
      volume: clamp(song.volume, 0, 2, 0.85),
      fadeIn: clamp(song.fadeIn, 0, 30, 0),
      fadeOut: clamp(song.fadeOut, 0, 30, 0),
      loop: song.loop !== false,
    })),
    imported: raw.imported && /^[a-f0-9]{16}$/.test(String(raw.imported.id))
      ? { id: String(raw.imported.id), name: String(raw.imported.name ?? '').slice(0, 120), duration: clamp(raw.imported.duration, 0, 86_400, 0) }
      : null,
  }
}

/** Black with silence, `seconds` long (cached): a bookend's time without the bookend. */
async function blankClip(seconds: number): Promise<string> {
  const path = join(OUT_DIR, `blank-${seconds}.mp4`)
  if (await exists(path)) return path
  const part = `${path}.part.mp4`
  await run('ffmpeg', ['-y', '-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=30', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', String(seconds), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', part], () => {})
  await rename(part, path)
  return path
}

export default defineEventHandler(async (event) => {
  const body = await readBody<{ project?: Partial<ReelProject>, brand?: Partial<ReelBrand>, boards?: BoardState[], blank?: { intro?: number, outro?: number } | null }>(event)
  // A landscape Short has no branding but keeps the bookends' time, black, so its music lands where the portrait one does.
  const blank = body?.blank ? { intro: clamp(body.blank.intro, 0, 30, 0), outro: clamp(body.blank.outro, 0, 30, 0) } : null
  const project = sanitise(body?.project ?? {})
  const brandText = sanitiseBrand(body?.brand)

  const caps = await capabilities()
  if (!caps.render) {
    throw createError({ statusCode: 501, statusMessage: 'This host has no ffmpeg, so it cannot render' })
  }

  // An imported edit is the footage; otherwise the match video is.
  const videoId = parseVideoId(project.videoId ?? '')
  if (!videoId && !project.imported) throw createError({ statusCode: 400, statusMessage: 'The project has no match video' })
  if (!activeClips(project).length) {
    throw createError({ statusCode: 400, statusMessage: 'The reel has no clips' })
  }

  const sourceFile = project.imported ? importPath(project.imported.id) : sourcePath(videoId!)
  if (!await exists(sourceFile)) {
    throw createError({
      statusCode: 409,
      statusMessage: project.imported ? 'The imported edit is gone from this machine: import it again' : 'The match video is not downloaded yet',
    })
  }

  // The branding is drawn per match and orientation (cached); a host without
  // HyperFrames still renders, with black bands and no bookends.
  const brand = brandText && await hasHyperframes() ? (await reelBrand(brandText, project.orientation, project.details[project.orientation])).paths : null
  const songs = (await Promise.all((project.songs ?? []).map(async (song) => {
    const path = musicPath(song.audioId)
    return await exists(path) ? { song, facts: await probe(path) } : null
  }))).filter(s => s !== null)
  const [source, intro, outro] = await Promise.all([
    probe(sourceFile),
    project.intro ? (brand ? probe(brand.intro) : blank?.intro ? probe(await blankClip(blank.intro)) : null) : null,
    project.outro ? (brand ? probe(brand.outro) : blank?.outro ? probe(await blankClip(blank.outro)) : null) : null,
  ])

  // The board as the editor read it from the tagged match: plain numbers only.
  const boards: BoardState[] = (Array.isArray(body?.boards) ? body.boards : []).slice(0, 320).map(b => ({
    sets: (Array.isArray(b?.sets) ? b.sets : []).slice(0, 5).map(s => [Math.round(clamp(s?.[0], 0, 99, 0)), Math.round(clamp(s?.[1], 0, 99, 0))] as [number, number]),
    serving: b?.serving === 1 || b?.serving === 2 ? b.serving : null,
    winner: b?.winner === 1 || b?.winner === 2 ? b.winner : null,
  }))

  // Named after the edit rather than after the moment: exporting the same reel
  // twice is a download, not a re-render.
  // `plan` changes when the render itself does, so a cached file made by an older one is not served.
  // The bookends' files are named after their picture and sound, so a re-made cue re-renders.
  const name = renderName({ plan: 6, project, brand, blank, boards, bookends: [intro?.path, outro?.path], source: source.duration, hdr: source.hdr, songs: songs.map(s => s.facts.duration) })
  const outputPath = join(OUT_DIR, `${name}.mp4`)
  const partPath = join(OUT_DIR, `${name}.part.mp4`)

  // The full video's scoreboard on every shot, when "print the score" is on.
  let scoreLists: (string | null)[] = []
  if (showsScoreboard(project) && boards.length && brandText && await hasHyperframes()) {
    // Every clip's score changes in one render: each animates in from the board before it in its clip.
    const board = (i: number) => boards[Math.min(i, boards.length - 1)]!
    const clips = activeClips(project)
    const seq = clips.flatMap(c => (c.marks ?? []).map((m, k) => [board(m.board), k ? board(c.marks![k - 1]!.board) : null] as [BoardState, BoardState | null]))
    const frames = await scoreboardFrames({
      colour: brandText.colour,
      s1: brandText.outro.s1 ?? '',
      s2: brandText.outro.s2 ?? '',
      r1: brandText.outro.r1 ?? '',
      r2: brandText.outro.r2 ?? '',
    }, seq)
    let next = 0
    scoreLists = await Promise.all(clips.map(async (clip, i) => {
      const marks = clip.marks?.length ? clip.marks : null
      if (!marks) return null
      const first = next
      next += marks.length
      // Output seconds: the source span divided by the speed.
      const items = marks.flatMap((m, k) => frames[first + k]
        ? boardStills(frames[first + k]!, ((marks[k + 1]?.at ?? clip.to - clip.from) - (k ? m.at : 0)) / clip.speed)
        : [])
      const list = join(OUT_DIR, `${name}-score${i}.ffconcat`)
      await writeFile(list, stillsList(items))
      return list
    }))
  }

  const plan = buildRenderPlan({
    project,
    look: await lookFilter(project.adjust),
    clipLooks: Object.fromEntries(await Promise.all(project.clips.map(async c => [c.id, await lookFilter(c.adjust)] as const))),
    source,
    songs,
    intro,
    outro,
    frame: brand?.frame ?? null,
    frameIn: brand?.frameIn ?? null,
    scoreLists,
    // ffmpeg writes beside the final name and the file is renamed once it is
    // complete: the cache below takes any file at outputPath as a finished
    // render, and a render cut off mid-way (server restart) must not be one.
    outputPath: partPath,
  })

  if (await exists(outputPath)) {
    return { ready: true, name, duration: plan.duration, job: null }
  }

  const job = startJob('render', `render:${name}`, async (report) => {
    report(0, 'Starting the render')
    // One ffmpeg per piece, then the join: progress is weighed by the seconds each writes.
    const total = plan.steps.reduce((sum, step) => sum + step.seconds, 0)
    let done = 0
    try {
      await Promise.all(plan.files.map(file => writeFile(file.path, file.content)))
      for (const [i, step] of plan.steps.entries()) {
        const label = i < plan.steps.length - 1 ? `Rendering piece ${i + 1} of ${plan.steps.length - 1}` : 'Joining the film'
        report(done / total, label)
        await run('ffmpeg', step.args, (p, m) => report(p === null ? null : (done + p * step.seconds) / total, m === 'Rendering' ? label : m), step.seconds)
        done += step.seconds
      }
      await rename(partPath, outputPath)
    }
    finally {
      await Promise.all([partPath, ...plan.temps].map(path => rm(path, { force: true })))
    }
    return { name, duration: plan.duration }
  })

  return { ready: false, name, duration: plan.duration, job }
})

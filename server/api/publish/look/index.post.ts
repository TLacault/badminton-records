import { mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { readAdjust } from '~~/shared/reel'
import { requireAdmin } from '../../../utils/auth'
import { lookFilter } from '../../../utils/look'
import { sourceFacts } from '../../../utils/publish'
import { frameFilter, outputFrame } from '../../../utils/publishFfmpeg'
import { HDR_TO_SDR } from '../../../utils/reelFfmpeg'
import { exists, OUT_DIR, parseVideoId, run, sourcePath, startJob } from '../../../utils/reel'

/**
 * A few seconds of the match through the look, made exactly as the full render
 * makes its picture (same tone mapping, crop, LUT, encoder), to check the look
 * before spending an hour on the film. One per match, replaced each time;
 * served as /api/reel/media/out/look-<match>.
 */
const num = (v: unknown, min: number, max: number, fallback: number) => {
  const x = Number(v)
  return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : fallback
}

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const body = await readBody<{ matchId?: string, videoId?: string, at?: number, seconds?: number, adjust?: unknown, crop?: { x: number, y: number, w: number, h: number } | null }>(event)
  const matchId = String(body?.matchId ?? '').replace(/[^\w-]/g, '').slice(0, 58)
  const videoId = parseVideoId(String(body?.videoId ?? ''))
  if (!matchId || !videoId) throw createError({ statusCode: 400, statusMessage: 'A match and its video are required' })
  const path = sourcePath(videoId)
  if (!(await exists(path))) throw createError({ statusCode: 409, statusMessage: 'Attach the original video file first' })

  const source = await sourceFacts(path)
  const seconds = num(body?.seconds, 1, 15, 5)
  const at = num(body?.at, 0, Math.max(0, source.duration - seconds), 0)
  const c = body?.crop
  const crop = c ? { x: num(c.x, 0, 1, 0), y: num(c.y, 0, 1, 0), w: num(c.w, 0.1, 1, 1), h: num(c.h, 0.1, 1, 1) } : null
  if (crop) {
    crop.w = Math.min(crop.w, 1 - crop.x)
    crop.h = Math.min(crop.h, 1 - crop.y)
  }
  const frame = outputFrame(source, crop, 1080)
  const look = [source.hdr && HDR_TO_SDR, await lookFilter(readAdjust(body?.adjust))].filter(Boolean).join(',')
  const name = `look-${matchId}`
  const out = join(OUT_DIR, `${name}.mp4`)

  const job = startJob('render', `look:${matchId}`, async (report) => {
    await mkdir(OUT_DIR, { recursive: true })
    const part = join(OUT_DIR, `${name}.part.mp4`)
    report(0, 'Rendering the look check')
    await run('ffmpeg', [
      '-y', '-v', 'error', '-progress', 'pipe:1', '-nostdin',
      '-ss', String(at), '-i', path, '-t', String(seconds),
      '-vf', `${frameFilter(crop, frame, look)},format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p',
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
      '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart',
      part,
    ], report, seconds)
    await rm(out, { force: true })
    await rename(part, out)
    return { name, at, seconds }
  })
  return { job }
})

import { rename } from 'node:fs/promises'
import { HDR_TO_SDR } from '../../utils/reelFfmpeg'
import { ensureDirs, exists, parseVideoId, probe, proxyPath, run, sourcePath, startJob } from '../../utils/reel'

/**
 * The preview copy of a cached source: 540p H.264, SDR, a keyframe every half
 * second. The sources are 4K60 VP9 10-bit HDR, which a browser decodes in
 * software: every cut and every scrub was a 4K seek, hence the freezes. This
 * copy seeks in a few milliseconds. Made once per video, at low priority;
 * renders keep reading the source.
 */
export default defineEventHandler(async (event) => {
  const body = await readBody<{ videoId?: string }>(event)
  const videoId = parseVideoId(body?.videoId ?? '')
  if (!videoId) throw createError({ statusCode: 400, statusMessage: 'Bad video id' })

  const out = proxyPath(videoId)
  if (await exists(out)) return { ready: true, job: null }
  const source = sourcePath(videoId)
  if (!await exists(source)) throw createError({ statusCode: 404, statusMessage: 'No cached source' })

  await ensureDirs()
  const job = startJob('source', `proxy:${videoId}`, async (report) => {
    const facts = await probe(source)
    report(0, 'Making the preview copy')
    // Written aside and renamed, so a half-made copy is never served.
    const part = out.replace(/\.mp4$/, '.part.mp4')
    await run('nice', [
      '-n', '10',
      'ffmpeg', '-y', '-v', 'error', '-progress', 'pipe:1',
      '-i', source,
      '-vf', ['scale=-2:540:flags=fast_bilinear', facts.hdr ? HDR_TO_SDR : 'format=yuv420p'].join(','),
      '-r', '30',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28',
      '-g', '15', '-keyint_min', '15', '-sc_threshold', '0',
      '-c:a', 'aac', '-b:a', '96k',
      '-movflags', '+faststart',
      part,
    ], report, facts.duration)
    await rename(part, out)
    return { videoId }
  })
  return { ready: false, job }
})

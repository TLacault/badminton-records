import { createWriteStream } from 'node:fs'
import { rename, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { HDR_TO_SDR } from '../../utils/reelFfmpeg'
import { capabilities, importPath, probe, run, startJob } from '../../utils/reel'

/**
 * Takes an edit made elsewhere (the request body is the file) and files it as
 * an H.264 SDR copy the browser can preview and the render can cut: phones
 * export HEVC, which Chrome cannot always decode, and sometimes HDR.
 * The render's portrait frame then centre-crops it into its 16:9 window, which
 * is exactly the picture an Edits export letterboxes in its 9:16 canvas.
 */
export default defineEventHandler(async (event) => {
  if (!(await capabilities()).render) {
    throw createError({ statusCode: 501, statusMessage: 'This host has no ffmpeg' })
  }
  const id = randomUUID().replace(/-/g, '').slice(0, 16)
  const target = importPath(id)
  const upload = `${target}.upload`
  try {
    await pipeline(event.node.req, createWriteStream(upload))
  }
  catch {
    await unlink(upload).catch(() => {})
    throw createError({ statusCode: 400, statusMessage: 'The upload was cut off' })
  }
  const facts = await probe(upload).catch(() => null)
  if (!facts?.duration) {
    await unlink(upload).catch(() => {})
    throw createError({ statusCode: 422, statusMessage: 'That file is not a video ffmpeg can read' })
  }

  const job = startJob('source', `import:${id}`, async (report) => {
    report(0, 'Preparing the edit')
    const part = `${target}.part.mp4`
    try {
      await run('ffmpeg', [
        '-y', '-v', 'error', '-progress', 'pipe:1',
        '-i', upload,
        ...(facts.hdr ? ['-vf', HDR_TO_SDR] : ['-pix_fmt', 'yuv420p']),
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-g', '30',
        ...(facts.hasAudio ? ['-c:a', 'aac', '-b:a', '192k'] : ['-an']),
        '-movflags', '+faststart',
        part,
      ], report, facts.duration)
      await rename(part, target)
    }
    finally {
      await unlink(upload).catch(() => {})
    }
    return { id, duration: (await probe(target)).duration }
  })
  return { id, job }
})

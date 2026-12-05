import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { capabilities, exists, loudnessPeaks, MUSIC_DIR, musicPath, probe, run, startJob } from '../../utils/reel'

const INTERVAL = 0.05

/**
 * A song from the user's disk (the request body; `?name=` its file name),
 * filed like a fetched one: `music/file-<hash>.m4a` and its measurements, so
 * the render can mix it and the timeline can draw it. Same bytes = same id.
 */
export default defineEventHandler(async (event) => {
  if (!(await capabilities()).render) throw createError({ statusCode: 501, statusMessage: 'This host has no ffmpeg' })
  const name = String(getQuery(event).name ?? 'Song').replace(/\.[^.]+$/, '').slice(0, 120)

  const upload = join(MUSIC_DIR, `upload-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  const hash = createHash('sha1')
  try {
    event.node.req.on('data', (chunk: Buffer) => hash.update(chunk))
    await pipeline(event.node.req, createWriteStream(upload))
  }
  catch {
    await unlink(upload).catch(() => {})
    throw createError({ statusCode: 400, statusMessage: 'The upload was cut off' })
  }
  const audioId = `file-${hash.digest('hex').slice(0, 16)}`
  const audio = musicPath(audioId)
  const meta = join(MUSIC_DIR, `${audioId}.json`)

  const job = startJob('music', `music:${audioId}`, async (report) => {
    try {
      if (!await exists(audio) || !await exists(meta)) {
        report(0, 'Reading the song')
        await run('ffmpeg', ['-y', '-v', 'error', '-i', upload, '-vn', '-c:a', 'aac', '-b:a', '256k', `${audio}.part.m4a`], report)
        await rename(`${audio}.part.m4a`, audio)
        report(0.9, 'Measuring the song')
        const [facts, peaks] = await Promise.all([probe(audio), loudnessPeaks(audio, INTERVAL)])
        await writeFile(meta, JSON.stringify({ videoId: audioId, title: name, duration: facts.duration, interval: INTERVAL, peaks: peaks.map(p => Math.round(p * 1000) / 1000) }))
      }
    }
    finally {
      await unlink(upload).catch(() => {})
    }
    return { track: JSON.parse(await readFile(meta, 'utf8')) }
  })
  return { job }
})

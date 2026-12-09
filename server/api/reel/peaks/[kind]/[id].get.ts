import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exists, importPath, IMPORT_DIR, loudnessPeaks, MUSIC_DIR, musicPath, proxyPath, songBeat, SOURCE_DIR, sourcePath } from '../../../../utils/reel'

const INTERVAL = 0.05
const SAFE = /^[\w-]{6,64}$/

/**
 * The loudness of a file, twenty readings a second, for the timeline to draw:
 * `music` (a song's measurements, made when it was fetched), `source` (the
 * match video's sound, read off the light preview copy when there is one) or
 * `import` (an imported edit's). Measured once, then cached beside the file.
 */
export default defineEventHandler(async (event) => {
  const kind = getRouterParam(event, 'kind') ?? ''
  const id = getRouterParam(event, 'id') ?? ''
  if (!SAFE.test(id)) throw createError({ statusCode: 400, statusMessage: 'Bad id' })

  if (kind === 'music') {
    const meta = join(MUSIC_DIR, `${id}.json`)
    if (!await exists(meta)) throw createError({ statusCode: 404, statusMessage: 'Unknown song' })
    const track = JSON.parse(await readFile(meta, 'utf8'))
    // The beat grid, measured once the first time it is asked for (null: no steady pulse).
    if (track.beat === undefined && await exists(musicPath(id))) {
      track.beat = await songBeat(musicPath(id)).catch(() => null)
      await writeFile(meta, JSON.stringify(track))
    }
    return track
  }

  const media = kind === 'source'
    ? (await exists(proxyPath(id)) ? proxyPath(id) : sourcePath(id))
    : kind === 'import' ? importPath(id) : null
  if (!media) throw createError({ statusCode: 400, statusMessage: 'Bad kind' })
  if (!await exists(media)) throw createError({ statusCode: 404, statusMessage: 'Not cached' })

  const cache = join(kind === 'source' ? SOURCE_DIR : IMPORT_DIR, `${id}.peaks.json`)
  if (await exists(cache)) return JSON.parse(await readFile(cache, 'utf8'))
  const peaks = (await loudnessPeaks(media, INTERVAL)).map(p => Math.round(p * 1000) / 1000)
  const result = { interval: INTERVAL, peaks }
  await writeFile(cache, JSON.stringify(result))
  return result
})

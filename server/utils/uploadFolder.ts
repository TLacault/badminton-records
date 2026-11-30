import { readdir, readFile, rm, stat } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { PUBLISH_DIR } from './publish'
import { CACHE_DIR, OUT_DIR, parseVideoId, sourcePath } from './reel'

/**
 * One folder per video to upload: the video named after its title (YouTube
 * prefills the title from the file name) and thumbnail.jpg, opened in the file
 * manager from the pipeline. The render it came from is noted next to the
 * folder (`<kind>.json`). Nothing is deleted on its own: Tim clears a match's
 * files by hand once its pipeline is finished (localFiles / clearLocalFiles).
 */
export const UPLOAD_DIR = join(CACHE_DIR, 'upload')
export const UPLOAD_KINDS = ['match', 'highlights', 'shorts'] as const
export type UploadKind = typeof UPLOAD_KINDS[number]

export function uploadFolder(matchIdRaw: string | undefined, kindRaw: string | undefined) {
  const matchId = (matchIdRaw ?? '').replace(/[^\w-]/g, '')
  const kind = UPLOAD_KINDS.find(k => k === kindRaw)
  if (!matchId || !kind) throw createError({ statusCode: 400, statusMessage: 'Bad match or kind' })
  return { matchId, kind, dir: join(UPLOAD_DIR, matchId, kind), note: join(UPLOAD_DIR, matchId, `${kind}.json`) }
}

/** A file name from a title: no slashes or control characters, short enough for any filesystem. */
export const fileStem = (title: string) => title.replace(/[/\\\0-\x1F]/g, '-').trim().slice(0, 150) || 'video'

/** Bytes freed by deleting `path`: a hard link seen before (upload folder → render) counts once. */
const bytesOf = async (path: string, seen: Set<string>): Promise<number> => {
  const s = await stat(path).catch(() => null)
  if (!s) return 0
  if (!s.isDirectory()) {
    const id = `${s.dev}:${s.ino}`
    if (seen.has(id)) return 0
    seen.add(id)
    return s.size
  }
  let total = 0
  for (const n of await readdir(path).catch(() => [] as string[])) total += await bytesOf(join(path, n), seen)
  return total
}

/**
 * Everything on this machine for one match: the raw, its YouTube-edit renders
 * (publish/<id>/), the upload folders and their notes, and the clip renders the
 * notes point at. Top-level entries only, a folder summed, paths relative to
 * the cache.
 */
export async function localFiles(matchIdRaw: string | undefined, videoIdRaw: unknown) {
  const matchId = (matchIdRaw ?? '').replace(/[^\w-]/g, '')
  if (!matchId) throw createError({ statusCode: 400, statusMessage: 'Bad match' })
  const videoId = typeof videoIdRaw === 'string' ? parseVideoId(videoIdRaw) : null
  const paths = videoId ? [sourcePath(videoId)] : []
  for (const root of [join(PUBLISH_DIR, matchId), join(UPLOAD_DIR, matchId)]) {
    for (const name of await readdir(root).catch(() => [] as string[])) paths.push(join(root, name))
  }
  for (const kind of UPLOAD_KINDS) {
    const source = await readFile(join(UPLOAD_DIR, matchId, `${kind}.json`), 'utf8').then((t: string) => resolve(String(JSON.parse(t).source ?? '')), () => null)
    if (source && (resolve(dirname(source)) + sep).startsWith(resolve(OUT_DIR) + sep) && !paths.includes(source)) paths.push(source)
  }
  const seen = new Set<string>()
  const files: { path: string, name: string, bytes: number }[] = []
  for (const path of paths) {
    if (!(await stat(path).catch(() => null))) continue
    files.push({ path, name: relative(CACHE_DIR, path).replace(`${sep}${matchId}`, ''), bytes: await bytesOf(path, seen) })
  }
  return { matchId, files }
}

export async function clearLocalFiles(matchIdRaw: string | undefined, videoIdRaw: unknown) {
  const { matchId, files } = await localFiles(matchIdRaw, videoIdRaw)
  await Promise.all(files.map(f => rm(f.path, { recursive: true, force: true })))
  await rm(join(PUBLISH_DIR, matchId), { recursive: true, force: true })
  await rm(join(UPLOAD_DIR, matchId), { recursive: true, force: true })
  return { removed: files.map(f => f.name) }
}

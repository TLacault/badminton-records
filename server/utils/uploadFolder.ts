import { readFile, rm } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { PUBLISH_DIR } from './publish'
import { CACHE_DIR, OUT_DIR } from './reel'

/**
 * One folder per video to upload: the video named after its title (YouTube
 * prefills the title from the file name) and thumbnail.jpg, opened in the file
 * manager from the pipeline. The render it came from is noted next to the
 * folder (`<kind>.json`), so that once the video is on YouTube the folder and
 * the render are both deleted.
 */
/** Recordings the session screen offers to upload as raws. */
export const VIDEO_FILE = /\.(?:mp4|mov|m4v|mkv|avi|webm)$/i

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

/**
 * The video is on YouTube: delete its upload folder and the render it was
 * linked from (the hard link alone frees nothing). Only a render inside our
 * own render dirs is ever removed. `keepNote` leaves the note's video id for
 * the pipeline to link by.
 */
export async function clearUpload(dir: string, note: string, keepNote = false) {
  const source = await readFile(note, 'utf8').then((t: string) => resolve(String(JSON.parse(t).source ?? ''))).catch(() => null)
  await rm(dir, { recursive: true, force: true })
  if (!keepNote) await rm(note, { force: true })
  const ours = source && [OUT_DIR, PUBLISH_DIR].some(root => resolve(dirname(source)) === resolve(root) || resolve(dirname(source)).startsWith(resolve(root) + sep))
  if (ours) await rm(source, { force: true })
  return { removed: dir, render: ours ? source : null }
}

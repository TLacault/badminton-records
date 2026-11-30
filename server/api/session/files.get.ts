import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { requireAdmin } from '../../utils/auth'
import { VIDEO_FILE } from '../../utils/uploadFolder'

/**
 * The videos in a folder on this machine (the camera's card, Downloads…), for
 * the session screen to upload as raws. Local only, like the renders.
 */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const raw = String(getQuery(event).dir ?? '').trim().replace(/^~(?=\/|$)/, homedir())
  if (!raw || !isAbsolute(raw)) throw createError({ statusCode: 400, statusMessage: 'Give the folder as a full path (~/Videos/2026-11-28)' })
  const dir = resolve(raw)
  const names = await readdir(dir).catch(() => {
    throw createError({ statusCode: 404, statusMessage: `No folder at ${dir}` })
  })
  const files = await Promise.all(names.filter(n => VIDEO_FILE.test(n) && !n.startsWith('.')).map(async (name) => {
    const s = await stat(join(dir, name))
    return { name, path: join(dir, name), bytes: s.size, modified: s.mtimeMs }
  }))
  // In filming order.
  return { dir, files: files.sort((a, b) => a.modified - b.modified) }
})

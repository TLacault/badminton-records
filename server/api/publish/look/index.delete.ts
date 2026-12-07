import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { requireAdmin } from '../../../utils/auth'
import { OUT_DIR } from '../../../utils/reel'

/** Deletes a match's look check once it has been watched. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const matchId = String(getQuery(event).matchId ?? '').replace(/[^\w-]/g, '').slice(0, 58)
  if (!matchId) throw createError({ statusCode: 400, statusMessage: 'Which match?' })
  await rm(join(OUT_DIR, `look-${matchId}.mp4`), { force: true })
  return { ok: true }
})

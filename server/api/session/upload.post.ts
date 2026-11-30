import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { requireAdmin } from '../../utils/auth'
import { youtubeAuth } from '../../utils/channelImport'
import { probe, startJob } from '../../utils/reel'
import { uploadVideo } from '../../utils/youtube'
import { VIDEO_FILE } from '../../utils/uploadFolder'

/**
 * Uploads one recording from this machine as a raw: unlisted (that is what
 * makes the import file it as the raw match), not made for kids. Runs as a
 * job; the session screen imports it and dates it once the id is back.
 */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const body = await readBody<{ path?: unknown, title?: unknown }>(event)
  const path = String(body?.path ?? '')
  const title = String(body?.title ?? '').trim()
  if (!isAbsolute(path) || !VIDEO_FILE.test(path) || !(await stat(path).then(s => s.isFile(), () => false))) {
    throw createError({ statusCode: 404, statusMessage: `No video at ${path}` })
  }
  if (!title || title.length > 100 || /[<>]/.test(title)) throw createError({ statusCode: 400, statusMessage: 'A title of 1 to 100 characters, without < or >' })
  const facts = await probe(path).catch(() => null)
  if (!facts?.duration) throw createError({ statusCode: 422, statusMessage: `${path} is incomplete or not a video` })
  const auth = await youtubeAuth(event)
  if (!('token' in auth)) throw createError({ statusCode: 501, statusMessage: 'Uploading needs YouTube OAuth (YOUTUBE_CLIENT_ID/SECRET/REFRESH_TOKEN)' })

  const job = startJob('upload', `raw-upload:${path}`, async (report) => {
    report(0, 'Starting the upload')
    const videoId = await uploadVideo(auth.token, path, { title, description: '', privacy: 'unlisted', madeForKids: false }, report)
    return { videoId }
  })
  return { job }
})

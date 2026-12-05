import { readFile, writeFile } from 'node:fs/promises'
import { requireAdmin } from '../../../../utils/auth'
import { youtubeAuth } from '../../../../utils/channelImport'
import { startJob } from '../../../../utils/reel'
import { studioSetup } from '../../../../utils/studio'
import { uploadFolder } from '../../../../utils/uploadFolder'

/** Sets up the uploaded video's end screen (and the highlights' card) in Studio again, as a job. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const { matchId, kind, note } = uploadFolder(getRouterParam(event, 'matchId'), getRouterParam(event, 'kind'))
  const readNote = async () => JSON.parse(await readFile(note, 'utf8').catch(() => '{}'))
  // The note's id (uploaded from here), else the linked video's the pipeline sends.
  const body = await readBody<{ videoId?: unknown, matchVideoId?: unknown }>(event).catch(() => null)
  const id = (v: unknown) => (typeof v === 'string' && /^[\w-]{11}$/.test(v) ? v : undefined)
  const videoId = (await readNote()).videoId as string | undefined ?? id(body?.videoId)
  if (!videoId) throw createError({ statusCode: 404, statusMessage: 'This video is not on the channel yet' })
  const auth = await youtubeAuth(event)
  if (!('token' in auth)) throw createError({ statusCode: 501, statusMessage: 'Studio setup needs YouTube OAuth on this server' })
  const job = startJob('studio', `studio:${matchId}:${kind}`, async (report) => {
    report(null, 'Setting up the end screen in Studio')
    const studio = await studioSetup(auth.token, matchId, kind, videoId, id(body?.matchVideoId)).catch((e: Error) => (e.message.startsWith('Studio') ? e.message : `Studio: ${e.message}`))
    await writeFile(note, JSON.stringify({ ...(await readNote()), studio }))
    return { studio }
  })
  return { job }
})

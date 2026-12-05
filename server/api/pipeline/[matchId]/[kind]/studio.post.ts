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
  const videoId = (await readNote()).videoId as string | undefined
  if (!videoId) throw createError({ statusCode: 404, statusMessage: 'This video was not uploaded from here' })
  const auth = await youtubeAuth(event)
  if (!('token' in auth)) throw createError({ statusCode: 501, statusMessage: 'Studio setup needs YouTube OAuth on this server' })
  const job = startJob('studio', `studio:${matchId}:${kind}`, async (report) => {
    report(null, 'Setting up the end screen in Studio')
    const studio = await studioSetup(auth.token, matchId, kind, videoId).catch((e: Error) => (e.message.startsWith('Studio') ? e.message : `Studio: ${e.message}`))
    await writeFile(note, JSON.stringify({ ...(await readNote()), studio }))
    return { studio }
  })
  return { job }
})

import { requireAdmin } from '../../../utils/auth'
import { runningJobFor } from '../../../utils/reel'
import { clearLocalFiles, UPLOAD_KINDS } from '../../../utils/uploadFolder'

/** Every local file of the match, by hand once its pipeline is finished. Not mid-upload. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const matchId = getRouterParam(event, 'matchId')
  if (UPLOAD_KINDS.some(k => runningJobFor(`upload:${matchId}:${k}`))) throw createError({ statusCode: 409, statusMessage: 'An upload is still running' })
  return clearLocalFiles(matchId, getQuery(event).video)
})

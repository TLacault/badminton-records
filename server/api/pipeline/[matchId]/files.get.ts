import { requireAdmin } from '../../../utils/auth'
import { localFiles } from '../../../utils/uploadFolder'

/** What "Delete local files" would remove for this match (?video=<raw id>). */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const { files } = await localFiles(getRouterParam(event, 'matchId'), getQuery(event).video)
  return { files: files.map(({ name, bytes }) => ({ name, bytes })) }
})

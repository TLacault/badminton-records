import { requireAdmin } from '../../../../utils/auth'
import { runningJobFor } from '../../../../utils/reel'
import { clearUpload, uploadFolder } from '../../../../utils/uploadFolder'

/**
 * The video is on YouTube: delete its upload folder and render. Not while its
 * upload is still running: the video shows on the channel (and gets linked by
 * title) mid-upload, and deleting then took thumbnail.jpg before the job set
 * it. The job clears the folder itself once the thumbnail is on.
 */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const { matchId, kind, dir, note } = uploadFolder(getRouterParam(event, 'matchId'), getRouterParam(event, 'kind'))
  if (runningJobFor(`upload:${matchId}:${kind}`)) return { removed: null, render: null, uploading: true }
  return clearUpload(dir, note)
})

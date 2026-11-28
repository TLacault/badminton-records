import { requireAdmin } from '../../../../utils/auth'
import { pauseJob } from '../../../../utils/reel'

/** Pauses (`{ paused: true }`) or resumes a running job's tools where they are. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const { paused } = await readBody<{ paused?: unknown }>(event)
  const job = pauseJob(getRouterParam(event, 'id') ?? '', paused === true)
  if (!job) throw createError({ statusCode: 404, statusMessage: 'No such job' })
  return job
})

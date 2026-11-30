import { requireAdmin } from '../../../../utils/auth'
import { cancelJob } from '../../../../utils/reel'

/** Stops a running job for good (its tools are killed); a new render can start at once. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const job = cancelJob(getRouterParam(event, 'id') ?? '')
  if (!job) throw createError({ statusCode: 404, statusMessage: 'No such job' })
  return job
})

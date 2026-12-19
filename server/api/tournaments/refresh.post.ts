import { requireAdmin } from '../../utils/auth'
import { MyffbadScrapeError } from '../../utils/myffbad'
import { refreshTournaments } from '../../utils/tournaments'

/**
 * The dashboard's refresh button: same job as the hourly cron.
 *
 *   POST /api/tournaments/refresh            → the stalest Badnet pages
 *   POST /api/tournaments/refresh {ids:[…]}  → these tournaments for sure
 */
export default defineEventHandler(async (event) => {
  const { client } = await requireAdmin(event)
  const body = await readBody<{ ids?: string[] } | null>(event).catch(() => null)
  try {
    return await refreshTournaments(client, { force: body?.ids?.slice(0, 20) })
  }
  catch (cause) {
    if (cause instanceof MyffbadScrapeError) throw createError({ statusCode: 502, statusMessage: cause.message })
    throw cause
  }
})

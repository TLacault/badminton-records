import type { Database } from '~/types/database.types'
import { serverSupabaseServiceRole } from '#supabase/server'
import { refreshTournaments } from '../../utils/tournaments'

/**
 * Hourly, from the relay worker's cron (relay/wrangler.toml), and daily from
 * vercel.json as a fallback. Vercel sends `Authorization: Bearer $CRON_SECRET`;
 * the worker sends the relay key both sides already share, so no secret has to
 * be copied from one to the other.
 */
export default defineEventHandler(async (event) => {
  const secret = process.env.CRON_SECRET
  const relayKey = process.env.MYFFBAD_RELAY_KEY
  const fromVercel = !!secret && getHeader(event, 'authorization') === `Bearer ${secret}`
  const fromRelay = !!relayKey && getHeader(event, 'x-relay-key') === relayKey
  if (!fromVercel && !fromRelay) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }
  return refreshTournaments(serverSupabaseServiceRole<Database>(event))
})

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~/types/database.types'
import { familyOf, readSettings, thumbnailLines } from '~~/shared/publish'
import { thumbnailFiles } from '~/utils/thumbnail'

/**
 * The YouTube thumbnail a match will go up with, drawn from its setup (players,
 * type, the YouTube tool's text) the moment the setup holds the players: the
 * library shows the real card before anything is rendered. Drawn one at a
 * time (they are canvases) and kept for the session of the page.
 */
const drawn = new Map<string, Promise<string | null>>()
let queue: Promise<unknown> = Promise.resolve()

export function generatedThumb(client: SupabaseClient<Database>, matchId: string): Promise<string | null> {
  if (!drawn.has(matchId)) {
    const job = queue.then(async () => {
      const [m, participants] = await Promise.all([
        client.from('matches').select('*, match_types(slug, label)').eq('id', matchId).maybeSingle(),
        client.from('match_players').select('slot, player_id, players(*)').eq('match_id', matchId),
      ])
      // Setup done = both sides have someone on them.
      const slots = (participants.data ?? []).filter(p => p.players).map(p => p.slot)
      if (!m.data || !slots.some(s => s <= 2) || !slots.some(s => s >= 3)) return null
      const info = matchInfoFrom(m.data, participants.data ?? [])
      const family = familyOf(info)
      const { jpeg } = await thumbnailFiles({ template: family.template, lines: thumbnailLines(info, readSettings(m.data.publish_settings)), colour: family.colour })
      return URL.createObjectURL(jpeg)
    }).catch(() => null)
    queue = job
    drawn.set(matchId, job)
  }
  return drawn.get(matchId)!
}

/** After the setup changed: the next look draws it again. */
export const forgetThumb = (matchId: string) => drawn.delete(matchId)

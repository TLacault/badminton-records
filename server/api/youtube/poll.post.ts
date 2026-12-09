import { requireAdmin } from '../../utils/auth'
import { importChannel, youtubeAuth } from '../../utils/channelImport'
import { latestPlaylistIds, resolveUploadsPlaylist } from '../../utils/youtube'

/**
 * The every-ten-minutes look for new uploads (the admin pages call it while open).
 * Cheap on purpose: the uploads playlist id is kept, and the look is one
 * playlistItems page (1 quota unit) against the ids the library holds. Only an
 * id never seen before runs the full import. An upload the import leaves out
 * (still private, processing) is remembered, so it does not re-run the import
 * at every look until it goes up.
 */
let playlist: { handle: string, id: string } | null = null
const tried = new Set<string>()

export default defineEventHandler(async (event) => {
  const { client, userId } = await requireAdmin(event)
  const { youtubeChannelHandle } = useRuntimeConfig(event)
  const auth = await youtubeAuth(event)
  if (playlist?.handle !== youtubeChannelHandle) {
    playlist = { handle: youtubeChannelHandle, id: (await resolveUploadsPlaylist(youtubeChannelHandle, auth)).uploadsPlaylistId }
  }
  const latest = await latestPlaylistIds(playlist.id, auth)
  const { data: known } = await client.from('matches').select('youtube_video_id').in('youtube_video_id', latest)
  const have = new Set((known ?? []).map(r => r.youtube_video_id))
  const unseen = latest.filter(id => !have.has(id) && !tried.has(id))
  if (!unseen.length) return { imported: 0, raws: [] as { id: string, videoId: string }[] }

  unseen.forEach(id => tried.add(id))
  const result = await importChannel({ event, client, userId })
  const { data: rows } = await client.from('matches').select('id, youtube_video_id, video_kind').in('youtube_video_id', unseen)
  return {
    imported: result.imported,
    raws: (rows ?? []).filter(r => r.video_kind === 'raw').map(r => ({ id: r.id, videoId: r.youtube_video_id! })),
  }
})

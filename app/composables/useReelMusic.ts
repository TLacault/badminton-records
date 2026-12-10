import type { Beat, ReelJob, ReelProject, ReelSong, ReelTrack } from '~~/shared/reel'
import { useReelJob } from './useReelJob'
import { clipId, fitMusicStart, parseVideoIdLoose, songSpan, SONG_VOLUME } from '~~/shared/reel'

/** `beat`: the song's tempo and first beat (music only; null = no steady pulse). */
export interface Peaks { interval: number, peaks: number[], beat?: Beat | null }

/**
 * The music tracks: songs fetched (YouTube) or uploaded (a file), each filed
 * on the host so the render can mix it, each measured (twenty loudness
 * readings a second) so the timeline can draw it and a beat can be lined up.
 *
 * Also the loudness of the footage itself (the match, or an imported edit),
 * drawn under the shots: that is what a song is synced against.
 */
export function useReelMusic(
  project: Ref<ReelProject>,
  edit: (change: (draft: ReelProject) => void, options?: { record?: boolean }) => void,
) {
  const job = useReelJob()
  const error = ref<string | null>(null)
  /** Measurements by audio id; filled as songs are added or a saved project opens. */
  const peaks = reactive(new Map<string, Peaks>())
  const soundPeaks = ref<Peaks | null>(null)

  const songs = computed(() => project.value.songs ?? [])
  const url = (song: ReelSong) => `/api/reel/media/music/${song.audioId}`

  /** A new track at film second `at`: the loudest stretch of the song that fills the rest of the film. */
  function add(track: ReelTrack, source: string, at: number, film: number) {
    peaks.set(track.videoId, { interval: track.interval, peaks: track.peaks })
    // The beat grid is measured on first ask: fetched now so the marks show.
    $fetch<Peaks>(`/api/reel/peaks/music/${track.videoId}`).then(p => peaks.set(track.videoId, p)).catch(() => {})
    const need = Math.max(1, film - at)
    const song: ReelSong = {
      id: clipId(),
      audioId: track.videoId,
      title: track.title,
      url: source,
      duration: track.duration,
      at: Math.round(at * 1000) / 1000,
      startAt: Math.round(fitMusicStart(track.peaks, track.interval, need, track.duration) * 100) / 100,
      length: null,
      volume: SONG_VOLUME[project.value.orientation],
      fadeIn: 1.2,
      fadeOut: 2,
      loop: true,
    }
    edit((draft) => {
      draft.songs = [...(draft.songs ?? []), song]
    })
    return song.id
  }

  async function importUrl(raw: string, at: number, film: number): Promise<string | null> {
    error.value = null
    const videoId = parseVideoIdLoose(raw)
    if (!videoId) {
      error.value = 'That does not look like a YouTube link'
      return null
    }
    try {
      const started = await $fetch<{ ready: boolean, job: ReelJob | null, track?: ReelTrack }>('/api/reel/music', { method: 'POST', body: { url: raw } })
      const result = started.ready ? { track: started.track } : await job.watch(started.job!) as { track?: ReelTrack }
      if (!result.track) throw new Error('The track came back empty')
      return add(result.track, raw, at, film)
    }
    catch (cause) {
      error.value = (cause as { statusMessage?: string })?.statusMessage ?? (cause instanceof Error ? cause.message : String(cause))
      return null
    }
  }

  async function importFile(file: File, at: number, film: number): Promise<string | null> {
    error.value = null
    try {
      const started = await $fetch<{ job: ReelJob }>(`/api/reel/music-file?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file })
      const result = await job.watch(started.job) as { track?: ReelTrack }
      if (!result.track) throw new Error('The song came back empty')
      return add(result.track, file.name, at, film)
    }
    catch (cause) {
      error.value = (cause as { statusMessage?: string })?.statusMessage ?? (cause instanceof Error ? cause.message : String(cause))
      return null
    }
  }

  /** Re-picks the song's loudest window for the length it plays. */
  function autoFit(id: string, film: number) {
    const song = songs.value.find(s => s.id === id)
    const measured = song && peaks.get(song.audioId)
    if (!song || !measured) return
    const span = songSpan(song, film)
    const startAt = fitMusicStart(measured.peaks, measured.interval, span.to - span.from, song.duration)
    edit((draft) => {
      const target = draft.songs?.find(s => s.id === id)
      if (target) target.startAt = Math.round(startAt * 100) / 100
    })
  }

  // Measurements for songs a saved project names, and for the footage's sound.
  watch(() => songs.value.map(s => s.audioId).join(), () => {
    for (const song of songs.value) {
      if (peaks.has(song.audioId)) continue
      $fetch<Peaks>(`/api/reel/peaks/music/${song.audioId}`).then(p => peaks.set(song.audioId, p)).catch(() => {})
    }
  }, { immediate: true })

  /** `kind/id` of the footage (source/<videoId> or import/<id>), or null when not on this host. */
  function loadSound(footage: string | null) {
    soundPeaks.value = null
    if (!footage) return
    $fetch<Peaks>(`/api/reel/peaks/${footage}`).then((p) => {
      soundPeaks.value = p
    }).catch(() => {})
  }

  return {
    songs,
    peaks,
    soundPeaks,
    url,
    error,
    importing: job.running,
    progress: job.progress,
    importUrl,
    importFile,
    autoFit,
    loadSound,
  }
}

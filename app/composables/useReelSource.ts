import type { ReelJob } from '~~/shared/reel'

export type SourceMode = 'local' | 'cached' | 'youtube' | 'none'

/**
 * Where the pictures come from.
 *
 * Three answers, in order of how well they behave. A file the user attached
 * from their own disk is best — it scrubs instantly and costs nothing. A copy
 * this host has already pulled down is the same thing over HTTP with range
 * requests, which is what makes frame-accurate preview possible on a phone.
 * The YouTube embed is the fallback: it plays, it seeks approximately, and it
 * cannot be rendered from — which is exactly what the export panel says.
 */
export function useReelSource(videoId: Ref<string | null>) {
  const { caps, refresh, canDownload } = useReelCapabilities()
  const download = useReelJob()

  const file = useState<File | null>('reel-source-file', () => null)
  const objectUrl = ref<string | null>(null)
  /** Length of the attached or cached file, once the player has read it. */
  const duration = ref(0)

  const cached = computed(() =>
    Boolean(videoId.value && caps.value?.cachedSources.includes(videoId.value)),
  )

  const mode = computed<SourceMode>(() => {
    if (file.value) return 'local'
    if (cached.value) return 'cached'
    return videoId.value ? 'youtube' : 'none'
  })

  const url = computed(() => {
    if (mode.value === 'local') return objectUrl.value
    if (mode.value === 'cached') return `/api/reel/media/source/${videoId.value}`
    return null
  })

  /** True when the source can be cut frame by frame and handed to ffmpeg. */
  const precise = computed(() => mode.value === 'local' || mode.value === 'cached')

  function attach(next: File | null) {
    if (objectUrl.value) URL.revokeObjectURL(objectUrl.value)
    objectUrl.value = next ? URL.createObjectURL(next) : null
    file.value = next
  }

  onBeforeUnmount(() => {
    if (objectUrl.value) URL.revokeObjectURL(objectUrl.value)
  })

  /** Pulls the video down with yt-dlp on the host; `force` replaces a cached copy (another quality). */
  async function fetchSource(height = 2160, force = false) {
    if (!videoId.value) return
    const started = await $fetch<{ ready: boolean, job: ReelJob | null, duration?: number }>(
      '/api/reel/source',
      { method: 'POST', body: { videoId: videoId.value, height, force } },
    )
    if (started.ready) {
      await refresh()
      if (started.duration) duration.value = started.duration
      return
    }
    if (started.job) {
      const result = await download.watch(started.job)
      if (typeof result.duration === 'number') duration.value = result.duration
      await refresh()
    }
  }

  const uploading = ref(false)

  /**
   * Hands an attached file to the server, which is where the render runs. The
   * object URL the preview plays is invisible to it. Once copied the source
   * counts as cached, so this happens once per match.
   */
  async function upload() {
    if (!file.value || !videoId.value || cached.value) return
    uploading.value = true
    try {
      await $fetch(`/api/reel/source/${videoId.value}`, { method: 'PUT', body: file.value })
      await refresh()
    }
    finally {
      uploading.value = false
    }
  }

  // ── The preview copy (see server/api/reel/proxy.post.ts) ──
  const proxyJob = useReelJob()
  const proxyReady = ref(false)

  /** Asks for the light preview copy of a cached source; resolves once it exists. Called by the visible editor only. */
  async function ensureProxy() {
    if (!cached.value || !videoId.value || proxyReady.value || proxyJob.running.value) return
    const id = videoId.value
    try {
      const started = await $fetch<{ ready: boolean, job: ReelJob | null }>('/api/reel/proxy', { method: 'POST', body: { videoId: id } })
      if (!started.ready && started.job) await proxyJob.watch(started.job)
      if (id === videoId.value) proxyReady.value = true
    }
    catch {
      // The preview stays on the source: slower, never broken.
    }
  }
  watch(videoId, () => (proxyReady.value = false))

  /** What the preview plays: the light copy once made, else the source itself. */
  const previewUrl = computed(() => (mode.value === 'cached' && proxyReady.value ? `/api/reel/media/proxy/${videoId.value}` : url.value))

  async function forget() {
    if (!videoId.value) return
    await $fetch(`/api/reel/source/${videoId.value}`, { method: 'DELETE' })
    proxyReady.value = false
    await refresh()
  }

  return {
    caps,
    canDownload,
    file,
    mode,
    url,
    previewUrl,
    ensureProxy,
    proxyProgress: computed(() => (proxyJob.running.value ? proxyJob.progress.value ?? 0 : null)),
    cached,
    precise,
    duration,
    attach,
    fetchSource,
    upload,
    uploading,
    forget,
    job: download.job,
    progress: download.progress,
    message: computed(() => download.job.value?.message ?? ''),
    downloading: download.running,
    error: download.error,
  }
}

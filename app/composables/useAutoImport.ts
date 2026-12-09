/**
 * New uploads come in by themselves: every ten minutes, while any admin page is
 * open, the channel is looked at (/api/youtube/poll, one quota unit when
 * nothing is new). A new raw starts downloading at once on a host that can
 * (the laptop under `pnpm dev:hosted`: yt-dlp and ffmpeg are there), so it is
 * ready to tag on arrival. One tab does the looking: the others see its stamp.
 */
export function useAutoImport() {
  const last = useState<{ at: number, imported: number, downloading: string[] } | null>('auto-import', () => null)
  if (import.meta.server) return last

  const EVERY = 10 * 60_000
  const STAMP = 'ust-auto-import-at'
  const { caps, refresh: refreshCaps } = useReelCapabilities()

  async function look() {
    if (Date.now() - Number(localStorage.getItem(STAMP) ?? 0) < EVERY - 5_000) return
    localStorage.setItem(STAMP, String(Date.now()))
    const res = await $fetch<{ imported: number, raws: { id: string, videoId: string }[] }>('/api/youtube/poll', { method: 'POST' }).catch(() => null)
    if (!res) return
    const downloading: string[] = []
    if (res.raws.length) {
      if (!caps.value) await refreshCaps()
      if (caps.value?.download) {
        for (const raw of res.raws) {
          await $fetch('/api/reel/source', { method: 'POST', body: { videoId: raw.videoId } }).then(() => downloading.push(raw.id), () => {})
        }
      }
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('Badminton Records', { body: `${res.raws.length} new match${res.raws.length > 1 ? 'es' : ''} on the channel${downloading.length ? ': downloading' : ''}` })
      }
    }
    last.value = { at: Date.now(), imported: res.imported, downloading }
    if (res.imported) await refreshNuxtData()
  }

  onMounted(() => {
    look()
    const timer = setInterval(look, EVERY)
    onBeforeUnmount(() => clearInterval(timer))
  })
  return last
}

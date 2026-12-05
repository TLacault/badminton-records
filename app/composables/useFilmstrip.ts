/**
 * Thumbnails of the match video for the timeline, grabbed in the browser off
 * the attached or cached file: a hidden <video> seeks, a canvas draws it.
 *
 * One frame per `step` seconds of source, cached for the session, fetched
 * newest-request-first so whatever just scrolled into view comes in before
 * what scrolled past. No file (YouTube embed only) = no frames: the timeline
 * draws plain blocks.
 * ponytail: one decoder, sequential seeks; a 4K source fills ~5 frames/s. A server-side sprite sheet if that is too slow.
 */
export function useFilmstrip(url: Ref<string | null>, step = 1) {
  const frames = reactive(new Map<number, string>())
  const wanted: number[] = []
  const asked = new Set<number>()
  let video: HTMLVideoElement | null = null
  let canvas: HTMLCanvasElement | null = null
  let busy = false
  /** Bumped on a new url: a grab still waiting on the old file's seek is abandoned, not waited for. */
  let generation = 0

  watch(url, () => {
    generation += 1
    busy = false
    frames.clear()
    asked.clear()
    wanted.length = 0
    video?.removeAttribute('src')
    video = null
  })

  const key = (second: number) => Math.max(0, Math.round(second / step) * step)

  async function pump() {
    if (busy || !url.value || import.meta.server) return
    busy = true
    const mine = generation
    try {
      if (!video) {
        video = document.createElement('video')
        video.muted = true
        video.preload = 'auto'
        video.src = url.value
        await new Promise<void>((resolve, reject) => {
          video!.addEventListener('loadeddata', () => resolve(), { once: true })
          video!.addEventListener('error', () => reject(new Error('filmstrip')), { once: true })
        })
        canvas = document.createElement('canvas')
        canvas.height = 90
        canvas.width = Math.round(90 * (video.videoWidth / video.videoHeight || 16 / 9))
      }
      while (wanted.length && video) {
        const second = wanted.pop()!
        const el: HTMLVideoElement = video
        await new Promise<void>((resolve) => {
          el.addEventListener('seeked', () => resolve(), { once: true })
          el.currentTime = Math.min(second, (el.duration || second) - 0.05)
        })
        if (mine !== generation) return
        canvas!.getContext('2d')!.drawImage(el, 0, 0, canvas!.width, canvas!.height)
        frames.set(second, canvas!.toDataURL('image/jpeg', 0.6))
      }
    }
    catch {
      // An unreadable file leaves the blocks plain; nothing else depends on it.
    }
    finally {
      if (mine === generation) busy = false
    }
  }

  /** The frame nearest `second`, or null while it is on its way (asking for it is what fetches it). */
  function frame(second: number): string | null {
    const k = key(second)
    const hit = frames.get(k)
    if (hit) return hit
    if (url.value && !asked.has(k)) {
      asked.add(k)
      wanted.push(k)
      queueMicrotask(pump)
    }
    return null
  }

  return { frame, enabled: computed(() => Boolean(url.value)) }
}

<script setup lang="ts">
import type { Adjust, ReelProject, ReelSong, TimelinePiece } from '~~/shared/reel'
import type { PieceMedia, ReelControls } from '~/composables/useReelPlayback'
import { Pause, Play, SkipBack, SkipForward, Volume2, VolumeX } from '@lucide/vue'
import type { BoardState } from '~~/shared/publish'
import { ADJUST_KEYS, adjustCss, FRAME_IN_SECONDS, SHORT_FRAME, showsScoreboard, songGain, songTimeAt } from '~~/shared/reel'

/**
 * The preview.
 *
 * One player is dragged along the edit list rather than a film being built —
 * see `useReelPlayback`. What this component adds is everything the eye needs
 * for the edit to read as a film: the grade and the punch-in as CSS on the
 * frame, the scoreboard where the render lays it, and a dip over each join.
 *
 * None of that is the render. The render is ffmpeg, and it is the truth; this
 * is a rehearsal accurate enough to make decisions from, which is the trade
 * every editor makes with its own preview.
 */

const props = defineProps<{
  pieces: TimelinePiece[]
  project: ReelProject
  /** A file on disk or a cached copy. Null means the YouTube embed. */
  sourceUrl: string | null
  videoId: string | null
  /** The music tracks, each played by its own audio element. */
  songs: ReelSong[]
  introUrl: string | null
  outroUrl: string | null
  /** The portrait frame loop (mp4) the clips sit in; null = black bands. */
  frameUrl?: string | null
  /** The board at a source second (the tagged match), for "print the score"; null = none. */
  boardAt?: ((seconds: number) => BoardState | null) | null
  /** Side names on the board. */
  sides?: [string, string]
  colour?: string
  /** A rally previewed on its own: no frame build-in, no fade at the edges. */
  bare?: boolean
}>()

const portrait = computed(() => props.project.orientation !== 'landscape')

/** Where the match sits: the frame's window in portrait, the whole picture in landscape. */
const windowStyle = computed(() => portrait.value
  ? {
      top: `${(SHORT_FRAME.windowTop / SHORT_FRAME.height) * 100}%`,
      height: `${(SHORT_FRAME.windowHeight / SHORT_FRAME.height) * 100}%`,
    }
  : { top: '0', height: '100%' })

const pieces = computed(() => props.pieces)

const sourceEl = ref<HTMLVideoElement | null>(null)
const bookendEl = ref<HTMLVideoElement | null>(null)
/** By song id: refs collected in a v-for do not keep the list's order. */
const songEls = new Map<string, HTMLAudioElement>()
const embedHost = ref<HTMLElement | null>(null)

const embedded = computed(() => !props.sourceUrl && Boolean(props.videoId))
const embedId = computed(() => (embedded.value ? props.videoId : null))
const embed = useYouTubePlayer(embedHost, embedId)

const active = ref<PieceMedia>('source')
const muted = ref(false)

function bookendSrc(media: PieceMedia) {
  return media === 'intro' ? props.introUrl : props.outroUrl
}

/**
 * The stage as the engine drives it. Two video elements rather than one with a
 * swapped `src`: a bookend and the match are different files, and reloading
 * one element at a cut costs the half-second of black that the cut was
 * supposed to hide.
 */
const controls: ReelControls = {
  ready: () => (embedded.value ? embed.ready.value : Boolean(sourceEl.value?.readyState)),
  media: () => active.value,
  time: () => {
    if (active.value !== 'source') return bookendEl.value?.currentTime ?? 0
    return embedded.value ? embed.getTime() : (sourceEl.value?.currentTime ?? 0)
  },
  load: (media, seconds) => {
    active.value = media
    if (media === 'source') {
      controls.seek(seconds)
      return
    }
    const el = bookendEl.value
    const src = bookendSrc(media)
    if (!el || !src) return
    // Compared before assigning: setting `src` to what it already is reloads
    // the element in every browser, and the reel would stutter on every loop.
    if (!el.src.endsWith(src)) el.src = src
    el.currentTime = seconds
  },
  seek: (seconds) => {
    if (active.value !== 'source') {
      if (bookendEl.value) bookendEl.value.currentTime = seconds
      return
    }
    if (embedded.value) embed.seekTo(seconds)
    else if (sourceEl.value) sourceEl.value.currentTime = seconds
  },
  play: () => {
    if (active.value !== 'source') {
      bookendEl.value?.play().catch(() => {})
      sourceEl.value?.pause()
      return
    }
    bookendEl.value?.pause()
    if (embedded.value) embed.play()
    else sourceEl.value?.play().catch(() => {})
  },
  pause: () => {
    bookendEl.value?.pause()
    sourceEl.value?.pause()
    if (embedded.value) embed.pause()
    for (const el of songEls.values()) el.pause()
  },
  rate: (value) => {
    if (sourceEl.value) sourceEl.value.playbackRate = value
    if (embedded.value) embed.setRate(value)
  },
}

const controlsRef = shallowRef<ReelControls | null>(controls)

const playback = useReelPlayback(pieces, controlsRef, {
  overlap: () => (props.project.transition === 'cut' ? 0 : props.project.transitionSeconds),
})

const piece = computed(() => playback.piece.value)
const clip = computed(() => piece.value?.clip ?? null)

/** The look, as CSS. Deliberately the same list of names the renderer knows. */
const GRADE_CSS: Record<string, string> = {
  none: '',
  punch: 'contrast(1.12) saturate(1.3)',
  mono: 'grayscale(1) contrast(1.18)',
  warm: 'sepia(0.28) saturate(1.25) hue-rotate(-8deg)',
  cool: 'saturate(1.05) hue-rotate(8deg) brightness(1.02)',
  faded: 'contrast(0.88) brightness(1.04) saturate(0.72)',
}

/** The shot's filter, scaled by how far it has faded in / out at the playhead (the render blends the two pictures; close enough). */
const shotAdjust = computed(() => {
  const c = clip.value
  const p = piece.value
  if (!c?.adjust || !p) return c?.adjust
  const local = playback.position.value - p.startsAt
  const k = Math.max(0, Math.min(1, c.adjustIn ? local / c.adjustIn : 1, c.adjustOut ? (p.outSeconds - local) / c.adjustOut : 1))
  return Object.fromEntries(ADJUST_KEYS.map(key => [key, c.adjust![key] * k])) as unknown as Adjust
})

const frameStyle = computed(() => ({
  filter: [GRADE_CSS[clip.value?.grade ?? 'none'], adjustCss(shotAdjust.value), adjustCss(props.project.adjust)].filter(Boolean).join(' ') || 'none',
  transform: `scale(${clip.value?.zoom ?? 1})`,
}))

/** The full video's scoreboard, at the source second under the playhead. */
const board = computed(() => {
  const p = piece.value
  if (!p?.clip || !showsScoreboard(props.project) || !props.boardAt) return null
  return props.boardAt(p.from + (playback.position.value - p.startsAt) * p.speed)
})

/**
 * The portrait frame's bands come in after the intro and leave before the
 * outro, as the render's build-in does (short-frame.html, mode=in).
 */
const FRAME_MOTION = FRAME_IN_SECONDS
const frameOpacity = computed(() => {
  if (props.bare) return 1
  const clips = props.pieces.filter(p => p.kind === 'clip')
  const first = clips[0]
  const last = clips.at(-1)
  const at = playback.position.value
  if (!first || !last) return 1
  const fadeIn = (at - first.startsAt) / FRAME_MOTION
  const fadeOut = (last.startsAt + last.outSeconds - at) / FRAME_MOTION
  return Math.max(0, Math.min(1, fadeIn, fadeOut))
})

/**
 * Black over the head and tail of the reel. The joins are not drawn: one video
 * element cannot crossfade, and a dip at every cut read as a stutter. The
 * preview keeps the joins' timing, so it runs as long as the export.
 */
const veil = computed(() => {
  const position = playback.position.value
  const duration = playback.duration.value
  let opacity = 0
  if (props.project.fadeEdges && duration && !props.bare) {
    if (position < 0.5) opacity = 1 - position / 0.5
    if (position > duration - 0.8) opacity = Math.max(opacity, (position - (duration - 0.8)) / 0.8)
  }
  return { opacity, colour: 'black' }
})

// ── Sound ───────────────────────────────────────────────────────────────────

/**
 * Each song rides beside the picture on its own element, put back in place
 * whenever it drifts 80 ms from the film clock (every cut is a seek on the
 * video, which takes as long as it takes). Its volume follows the same fade
 * envelope as the render; an element cannot go past 100 %, so a boost is
 * heard at 100 % here.
 */
function syncMusic() {
  const t = playback.position.value
  const film = playback.duration.value
  props.songs.forEach((song) => {
    const el = songEls.get(song.id)
    if (!el) return
    const gain = songGain(song, t, film)
    const audible = gain > 0 || (t >= song.at && t < song.at + 0.05)
    el.volume = muted.value ? 0 : Math.min(1, gain)
    if (!playback.playing.value || !audible) {
      if (!el.paused) el.pause()
      return
    }
    const wanted = songTimeAt(song, t)
    if (Math.abs(el.currentTime - wanted) > 0.08) el.currentTime = wanted
    if (el.paused) el.play().catch(() => {})
  })
}

function syncVolume() {
  const level = muted.value ? 0 : Math.min(1, props.project.output.matchAudio)
  if (sourceEl.value) sourceEl.value.volume = level
  if (bookendEl.value) bookendEl.value.volume = muted.value ? 0 : Math.min(1, props.project.output.brandAudio ?? 1)
  if (embedded.value) embed.changeVolume(Math.round(level * 100) - embed.volume.value)
}

let frame = 0
function loop() {
  frame = requestAnimationFrame(loop)
  syncMusic()
}

onMounted(() => {
  frame = requestAnimationFrame(loop)
  syncVolume()
})
onBeforeUnmount(() => cancelAnimationFrame(frame))

watch(() => [props.project.output.matchAudio, props.project.output.brandAudio, muted.value, props.sourceUrl], syncVolume)

// A new source file, or the first one, leaves the player parked on nothing.
watch(() => props.sourceUrl, () => {
  nextTick(() => playback.seek(playback.position.value, { keepPlaying: false }))
})

function clock(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/** Scrubbing the strip under the preview. */
const scrub = ref<HTMLElement | null>(null)
const dragging = ref(false)

function seekFromPointer(event: PointerEvent) {
  const rect = scrub.value?.getBoundingClientRect()
  if (!rect?.width) return
  const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
  playback.seek(ratio * playback.duration.value)
}

function onDown(event: PointerEvent) {
  dragging.value = true
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
  seekFromPointer(event)
}
function onMove(event: PointerEvent) {
  if (dragging.value) seekFromPointer(event)
}
function onUp() {
  dragging.value = false
}

defineExpose({
  position: computed(() => playback.position.value),
  duration: computed(() => playback.duration.value),
  playing: computed(() => playback.playing.value),
  index: computed(() => playback.index.value),
  seek: playback.seek,
  goToPiece: playback.goToPiece,
  toggle: playback.toggle,
  pause: playback.pause,
})
</script>

<template>
  <div>
    <div
      data-testid="reel-stage"
      class="relative mx-auto max-w-full overflow-hidden rounded-2xl border border-line bg-black"
      :class="portrait ? 'aspect-[9/16] h-[min(70vh,calc(100vh-23rem),56rem)]' : 'aspect-video w-full'"
    >
      <video
        v-if="frameUrl"
        :src="frameUrl"
        class="absolute inset-0 h-full w-full"
        :style="{ opacity: frameOpacity, filter: `blur(${(1 - frameOpacity) * 12}px)`, transform: `scale(${1 + (1 - frameOpacity) * 0.08})` }"
        autoplay
        loop
        muted
        playsinline
        aria-hidden="true"
      />

      <!-- The match, in the frame's window. Everything the grade and the
           punch-in do is done here, so the overlays above stay sharp. -->
      <div class="absolute inset-x-0 overflow-hidden" :style="windowStyle">
        <div class="absolute inset-0 transition-[filter,transform] duration-300 ease-brand" :style="frameStyle">
          <video
            v-show="active === 'source' && !embedded"
            ref="sourceEl"
            :src="sourceUrl ?? undefined"
            class="h-full w-full object-cover"
            playsinline
            preload="auto"
          />
          <div
            v-show="active === 'source' && embedded"
            class="pointer-events-none h-full w-full"
          >
            <div ref="embedHost" class="h-full w-full" />
          </div>
        </div>

        <!-- The scoreboard, sized off the picture as brand/video/scoreboard.html
             draws it on 1920×1080 (cqw = 1% of the picture's width). -->
        <div
          v-if="board"
          data-testid="reel-scoreboard"
          class="pointer-events-none absolute inset-0 [container-type:size]"
          :style="{ '--c': colour ?? '#cb2543' }"
        >
          <div class="absolute grid grid-cols-[0.73cqw_auto_auto] bg-[rgba(8,7,10,.86)] text-white" style="left: 2.5cqw; top: 2.3cqw">
            <div class="row-span-2 bg-[var(--c)]" />
            <template v-for="side in [0, 1] as const" :key="side">
              <div
                class="flex items-center gap-[0.73cqw] pl-[1.04cqw] pr-[1.35cqw] font-display font-bold uppercase italic"
                :class="[side ? 'border-t border-white/10' : '', board.winner === side + 1 ? 'text-[var(--c)]' : '']"
                style="height: 3.23cqw; font-size: 1.56cqw; letter-spacing: .08cqw"
              >
                <span class="rounded-full" :class="board.serving === side + 1 && !board.winner ? 'bg-[var(--c)]' : ''" style="width: .73cqw; height: .73cqw" />
                {{ sides?.[side] }}
              </div>
              <div class="flex" :class="side ? 'border-t border-white/10' : ''">
                <span
                  v-for="(score, k) in board.sets"
                  :key="k"
                  class="grid place-items-center font-display font-black italic"
                  :class="k === board.sets.length - 1 && !board.winner ? 'bg-[var(--c)]' : score[side]! > score[1 - side]! ? '' : 'text-white/50'"
                  style="width: 3.33cqw; height: 3.23cqw; font-size: 2.4cqw"
                >{{ score[side] }}</span>
              </div>
            </template>
          </div>
        </div>
      </div>

      <!-- Intro and outro fill the whole picture. -->
      <video
        v-show="active !== 'source'"
        ref="bookendEl"
        class="absolute inset-0 h-full w-full bg-black object-contain"
        playsinline
        preload="auto"
      />

      <div
        class="pointer-events-none absolute inset-0 transition-opacity duration-100"
        :style="{ background: veil.colour, opacity: veil.opacity }"
        aria-hidden="true"
      />

      <p
        v-if="!pieces.length || (!sourceUrl && !embedded)"
        class="absolute inset-0 grid place-items-center px-6 text-center font-display text-sm uppercase tracking-[0.14em] text-white/60"
      >
        {{ !sourceUrl && !embedded ? $t('reel.noSource') : $t('reel.emptyStage') }}
      </p>

      <!-- Controls. Always up: this is an editing surface, and a bar that
           hides while you are deciding whether a cut works is a bar you fight. -->
      <div class="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent px-3 pb-2.5 pt-8">
        <div
          ref="scrub"
          class="group relative h-3 w-full cursor-pointer touch-none select-none"
          role="slider"
          :aria-valuemin="0"
          :aria-valuemax="Math.round(playback.duration.value)"
          :aria-valuenow="Math.round(playback.position.value)"
          :aria-label="$t('reel.scrub')"
          tabindex="0"
          @pointerdown="onDown"
          @pointermove="onMove"
          @pointerup="onUp"
          @pointercancel="onUp"
          @keydown.left.prevent="playback.seek(playback.position.value - 1)"
          @keydown.right.prevent="playback.seek(playback.position.value + 1)"
        >
          <div class="absolute inset-x-0 top-1 h-1 rounded-full bg-white/25">
            <div
              class="h-full rounded-full bg-accent shadow-[0_0_10px_var(--ui-accent)]"
              :style="{ width: `${playback.duration.value ? (playback.position.value / playback.duration.value) * 100 : 0}%` }"
            />
          </div>
        </div>

        <div class="mt-1 flex items-center gap-1.5">
          <button
            type="button"
            class="grid size-9 shrink-0 place-items-center rounded-lg text-white transition-colors hover:text-accent"
            :aria-label="playback.playing.value ? $t('reel.pause') : $t('reel.play')"
            @click="playback.toggle()"
          >
            <component :is="playback.playing.value ? Pause : Play" :size="18" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="grid size-9 shrink-0 place-items-center rounded-lg text-white/80 transition-colors hover:text-accent"
            :aria-label="$t('reel.previousClip')"
            @click="playback.step(-1)"
          >
            <SkipBack :size="16" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="grid size-9 shrink-0 place-items-center rounded-lg text-white/80 transition-colors hover:text-accent"
            :aria-label="$t('reel.nextClip')"
            @click="playback.step(1)"
          >
            <SkipForward :size="16" aria-hidden="true" />
          </button>

          <p class="ml-1 font-mono text-xs tabular-nums text-white/80">
            {{ clock(playback.position.value) }} / {{ clock(playback.duration.value) }}
          </p>

          <p
            v-if="piece"
            class="ml-auto hidden truncate font-display text-xs uppercase tracking-[0.12em] text-white/60 sm:block"
          >
            <template v-if="piece.kind === 'clip'">
              {{ $t('reel.clipN', { n: pieces.filter(p => p.kind === 'clip').indexOf(piece) + 1 }) }}
            </template>
            <template v-else>{{ piece.kind === 'intro' ? $t('reel.intro') : $t('reel.outro') }}</template>
          </p>

          <button
            type="button"
            class="ml-auto grid size-9 shrink-0 place-items-center rounded-lg text-white/80 transition-colors hover:text-accent sm:ml-1.5"
            :aria-label="muted ? $t('reel.unmute') : $t('reel.mute')"
            @click="muted = !muted"
          >
            <component :is="muted ? VolumeX : Volume2" :size="16" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>

    <audio v-for="song in songs" :key="song.id" :ref="el => el ? songEls.set(song.id, el as HTMLAudioElement) : songEls.delete(song.id)" :src="`/api/reel/media/music/${song.audioId}`" preload="auto" class="hidden" />
  </div>
</template>

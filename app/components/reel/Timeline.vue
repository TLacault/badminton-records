<script setup lang="ts">
import type { ReelClip, TimelinePiece } from '~~/shared/reel'
import { captionFor, slipClip, trimClip } from '~~/shared/reel'

/**
 * The film, as a strip under a fixed playhead (Edits / CapCut): the strip
 * moves, the line in the middle does not. Film time, so a shot's width is how
 * long it runs on screen.
 *
 * Mouse grammar:
 * - drag the strip, or scroll the wheel = scrub (pauses); ctrl+wheel = zoom
 * - click a shot = select it; click empty strip = seek there
 * - drag on a shot = scrub, like the strip; with Slide on (toolbar), dragging the
 *   selected shot slides its footage instead (same length, another moment)
 * - drag a selected shot's white edges = trim (snaps to the playhead)
 * - hold a shot (~0.3s), then drag = reorder (the strip zooms out to show them all)
 * - double-click a shot = split it there
 *
 * While a gesture runs the strip holds still (`held`) and the stage is sent
 * wherever the frame being decided is, then put back where it was.
 */

const props = defineProps<{
  pieces: TimelinePiece[]
  position: number
  selectedId: string | null
  sourceUrl: string | null
  sourceDuration: number
  /** A rally is being previewed on the stage: the strip steps back. */
  previewing?: boolean
  /** Slide mode: dragging the selected shot moves its footage, not the strip. */
  slide?: boolean
}>()

const emit = defineEmits<{
  seek: [seconds: number]
  pause: []
  select: [id: string | null]
  split: [seconds: number]
  change: [id: string, patch: Partial<ReelClip>, record: boolean]
  reorder: [id: string, beforeId: string | null]
}>()

const root = ref<HTMLElement | null>(null)
const width = ref(0)
let observer: ResizeObserver | null = null
onMounted(() => {
  observer = new ResizeObserver(([entry]) => (width.value = entry!.contentRect.width))
  observer.observe(root.value!)
})
onBeforeUnmount(() => observer?.disconnect())

const film = useFilmstrip(toRef(props, 'sourceUrl'))

// ── View ─────────────────────────────────────────────────────────────────────

const MIN_PPS = 4
const MAX_PPS = 400
const TRACK = 64
const TILE = Math.round(TRACK * 16 / 9)
/** Pixels per second of film. */
const pps = ref(48)
const clampPps = (v: number) => Math.min(MAX_PPS, Math.max(MIN_PPS, v))

const duration = computed(() => {
  const last = props.pieces.at(-1)
  return last ? last.startsAt + last.outSeconds : 0
})

/** The film second under the line: the stage's, or the one a gesture holds still. */
const held = ref<number | null>(null)
const viewTime = computed(() => held.value ?? props.position)
const offset = computed(() => width.value / 2 - viewTime.value * pps.value)
const clampTime = (t: number) => Math.min(Math.max(0, t), duration.value)

// Fits the film to the strip once, when both are known; zooming is the user's after that.
let fitted = false
watch([duration, width], ([d, w]) => {
  if (fitted || !d || !w) return
  fitted = true
  pps.value = clampPps(Math.min(80, (w * 0.8) / d))
})

function zoomBy(factor: number) {
  pps.value = clampPps(pps.value * factor)
}

/** A left trim keeps the shot's right edge (and everything after it) where it was until release. */
const shift = ref<{ index: number, seconds: number } | null>(null)
const settling = ref(false)

const blocks = computed(() => {
  let n = 0
  return props.pieces.map((piece, i) => {
    const next = props.pieces[i + 1]
    const span = next ? next.startsAt - piece.startsAt : piece.outSeconds
    const moved = shift.value && i >= shift.value.index ? shift.value.seconds : 0
    if (piece.kind === 'clip') n += 1
    return {
      piece,
      index: i,
      number: n,
      left: (piece.startsAt + moved) * pps.value,
      width: Math.max(2, span * pps.value),
    }
  })
})

type Block = (typeof blocks.value)[number]

/** Frames for the part of a shot that is on screen, one tile per TILE pixels. */
function tiles(block: Block) {
  const clip = block.piece.clip
  if (!clip || !film.enabled.value) return []
  const lo = Math.max(0, -offset.value - block.left)
  const hi = Math.min(block.width, width.value - offset.value - block.left)
  const out: { x: number, src: string | null }[] = []
  for (let x = Math.floor(lo / TILE) * TILE; x < hi; x += TILE) {
    out.push({ x, src: film.frame(clip.from + (x / pps.value) * clip.speed) })
  }
  return out
}

const tickStep = computed(() => [0.5, 1, 2, 5, 10, 15, 30, 60, 120].find(s => s * pps.value >= 64) ?? 300)
const ticks = computed(() => {
  const step = tickStep.value
  const lo = Math.max(0, -offset.value / pps.value)
  const hi = Math.min(duration.value, (width.value - offset.value) / pps.value)
  const out: number[] = []
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) out.push(t)
  return out
})

function label(seconds: number) {
  const m = Math.floor(seconds / 60)
  const s = seconds - m * 60
  return `${m}:${s < 10 ? '0' : ''}${Number.isInteger(s) ? s : s.toFixed(1)}`
}

// ── Gestures ─────────────────────────────────────────────────────────────────

type Drag =
  | { kind: 'scrub', x0: number, t0: number, moved: boolean }
  | { kind: 'press', id: string, x0: number, t0: number, timer: number, selected: boolean }
  | { kind: 'slip', id: string, x0: number, clip: ReelClip, startsAt: number, span: number, recorded: boolean }
  | { kind: 'trim', id: string, edge: 'from' | 'to', x0: number, clip: ReelClip, index: number, startsAt: number, edgeX: number, overlap: number, recorded: boolean }
  | { kind: 'reorder', id: string, x0: number, pps: number }

let drag: Drag | null = null
/** The shot being reordered: where the pointer is, and which shot it would land before. */
const lifted = ref<{ id: string, x: number, before: string | null } | null>(null)

const left = () => root.value?.getBoundingClientRect().left ?? 0
const filmAt = (clientX: number) => clampTime((clientX - left() - offset.value) / pps.value)

let queued: number | null = null
function seekSoon(t: number) {
  if (queued === null) {
    requestAnimationFrame(() => {
      emit('seek', queued!)
      queued = null
    })
  }
  queued = t
}

function hold() {
  emit('pause')
  if (held.value === null) held.value = props.position
}

/** Lets go of the strip once the stage has caught up with where it was held. */
function release(restore: boolean) {
  const at = held.value
  if (restore && at !== null) emit('seek', at)
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!drag) held.value = null
  }))
}

function listen() {
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onUp)
}

function unlisten() {
  window.removeEventListener('pointermove', onMove)
  window.removeEventListener('pointerup', onUp)
  window.removeEventListener('pointercancel', onUp)
}

function onDown(event: PointerEvent) {
  if (event.button !== 0 || drag) return
  hold()
  drag = { kind: 'scrub', x0: event.clientX, t0: viewTime.value, moved: false }
  listen()
}

function onClipDown(event: PointerEvent, block: Block) {
  if (event.button !== 0 || drag) return
  event.stopPropagation()
  hold()
  const id = block.piece.clip!.id
  const timer = window.setTimeout(() => startReorder(id, event.clientX), 450)
  drag = { kind: 'press', id, x0: event.clientX, t0: viewTime.value, timer, selected: id === props.selectedId }
  listen()
}

function onHandleDown(event: PointerEvent, block: Block, edge: 'from' | 'to') {
  if (event.button !== 0 || drag) return
  event.stopPropagation()
  hold()
  const next = props.pieces[block.index + 1]
  const piece = block.piece
  drag = {
    kind: 'trim',
    id: piece.clip!.id,
    edge,
    x0: event.clientX,
    clip: { ...piece.clip! },
    index: block.index,
    startsAt: piece.startsAt,
    edgeX: left() + offset.value + block.left + (edge === 'from' ? 0 : block.width),
    overlap: next ? piece.outSeconds - (next.startsAt - piece.startsAt) : 0,
    recorded: false,
  }
  listen()
}

function startReorder(id: string, x: number) {
  if (drag?.kind !== 'press') return
  drag = { kind: 'reorder', id, x0: x, pps: pps.value }
  // Zoomed out to the whole film, as Edits does, so any slot is in reach.
  if (duration.value) pps.value = clampPps((width.value * 0.9) / duration.value)
  held.value = duration.value / 2
  lifted.value = { id, x, before: null }
  updateLifted(x)
}

function updateLifted(x: number) {
  if (!lifted.value) return
  const t = filmAt(x)
  const target = blocks.value.find(b => b.piece.kind === 'clip' && b.piece.clip!.id !== lifted.value!.id && (b.left + b.width / 2) / pps.value > t)
  lifted.value = { ...lifted.value, x, before: target?.piece.clip?.id ?? null }
}

function commit(d: Extract<Drag, { recorded: boolean }>, patch: Partial<ReelClip>) {
  const changed = patch.from !== d.clip.from || patch.to !== d.clip.to
  if (!changed && !d.recorded) return
  emit('change', d.id, patch, !d.recorded)
  d.recorded = true
}

function onMove(event: PointerEvent) {
  const d = drag
  if (!d) return
  const dx = event.clientX - d.x0

  if (d.kind === 'press') {
    if (Math.abs(dx) < 4) return
    clearTimeout(d.timer)
    const block = blocks.value.find(b => b.piece.clip?.id === d.id)
    if (d.selected && props.slide && block) {
      const piece = block.piece
      drag = { kind: 'slip', id: d.id, x0: d.x0, clip: { ...piece.clip! }, startsAt: piece.startsAt, span: block.width / pps.value, recorded: false }
    }
    else {
      drag = { kind: 'scrub', x0: d.x0, t0: d.t0, moved: true }
    }
    onMove(event)
    return
  }

  if (d.kind === 'scrub') {
    if (Math.abs(dx) > 3) d.moved = true
    if (!d.moved) return
    held.value = clampTime(d.t0 - dx / pps.value)
    seekSoon(held.value)
    return
  }

  if (d.kind === 'slip') {
    // Dragging the picture right brings earlier footage in, like pulling film through a gate.
    const next = slipClip(d.clip, (-dx / pps.value) * d.clip.speed, props.sourceDuration)
    commit(d, { from: next.from, to: next.to })
    const at = held.value ?? 0
    seekSoon(at >= d.startsAt && at < d.startsAt + d.span ? at : d.startsAt + 0.01)
    return
  }

  if (d.kind === 'trim') {
    let move = dx
    const centre = left() + width.value / 2
    if (Math.abs(d.edgeX + move - centre) < 8) move = centre - d.edgeX
    const next = trimClip(d.clip, d.edge, d.clip[d.edge] + (move / pps.value) * d.clip.speed, props.sourceDuration)
    commit(d, { from: next.from, to: next.to })
    if (d.edge === 'from') {
      shift.value = { index: d.index, seconds: (next.from - d.clip.from) / d.clip.speed }
      seekSoon(d.startsAt + 0.01)
    }
    else {
      seekSoon(d.startsAt + Math.max(0.01, (next.to - next.from) / next.speed - d.overlap - 0.04))
    }
    return
  }

  if (d.kind === 'reorder') updateLifted(event.clientX)
}

function onUp(event: PointerEvent) {
  const d = drag
  drag = null
  unlisten()
  if (!d) return

  if (d.kind === 'press') {
    clearTimeout(d.timer)
    emit('select', d.id)
    release(false)
  }
  else if (d.kind === 'scrub') {
    if (!d.moved) {
      // A click on the empty strip: go there, and drop the selection.
      emit('select', null)
      held.value = filmAt(event.clientX)
      emit('seek', held.value)
    }
    release(false)
  }
  else if (d.kind === 'slip') {
    release(true)
  }
  else if (d.kind === 'trim') {
    if (shift.value) {
      settling.value = true
      shift.value = null
      setTimeout(() => (settling.value = false), 220)
    }
    release(true)
  }
  else if (d.kind === 'reorder') {
    const l = lifted.value
    lifted.value = null
    pps.value = d.pps
    if (l) emit('reorder', l.id, l.before)
    emit('select', d.id)
    release(true)
  }
}

let wheelTimer = 0
function onWheel(event: WheelEvent) {
  if (drag) return
  const unit = event.deltaMode === 1 ? 16 : 1
  if (event.ctrlKey || event.metaKey) {
    zoomBy(Math.exp(-event.deltaY * unit * 0.0025))
    return
  }
  const delta = (Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY) * unit
  hold()
  held.value = clampTime(held.value! + delta / pps.value)
  seekSoon(held.value)
  clearTimeout(wheelTimer)
  wheelTimer = window.setTimeout(() => {
    if (!drag) held.value = null
  }, 180)
}

function onDouble(event: MouseEvent) {
  emit('split', filmAt(event.clientX))
}

onBeforeUnmount(unlisten)

/** Where the insertion line goes while reordering: before a shot, or after the last one. */
const insertX = computed(() => {
  const l = lifted.value
  if (!l) return null
  const clips = blocks.value.filter(b => b.piece.kind === 'clip' && b.piece.clip!.id !== l.id)
  const target = l.before ? clips.find(b => b.piece.clip!.id === l.before) : clips.at(-1)
  if (!target) return null
  return l.before ? target.left : target.left + target.width
})

defineExpose({ zoomBy })
</script>

<template>
  <div
    ref="root"
    data-testid="reel-timeline"
    class="relative h-[6.75rem] touch-none select-none overflow-hidden rounded-xl border border-line bg-bg-deep transition-opacity duration-200"
    :class="[previewing ? 'opacity-40' : '', lifted ? 'cursor-grabbing' : 'cursor-ew-resize']"
    @pointerdown="onDown"
    @wheel.prevent="onWheel"
  >
    <!-- Ruler -->
    <div class="pointer-events-none absolute inset-x-0 top-0 h-6">
      <span
        v-for="tick in ticks"
        :key="tick"
        class="absolute top-1.5 h-4 border-l border-line pl-1 font-mono text-[0.625rem] leading-none tabular-nums text-ink-subtle"
        :style="{ left: `${offset + tick * pps}px` }"
      >{{ label(tick) }}</span>
    </div>

    <!-- The film -->
    <div class="absolute left-0 top-7" :style="{ height: `${TRACK}px`, transform: `translateX(${offset}px)` }">
      <div
        v-for="block in blocks"
        :key="block.piece.id"
        class="absolute inset-y-0 px-px"
        :class="settling ? 'transition-[left,width] duration-200 ease-out' : ''"
        :style="{ left: `${block.left}px`, width: `${block.width}px` }"
      >
        <div
          v-if="block.piece.kind !== 'clip'"
          class="grid h-full place-items-center overflow-hidden rounded-md bg-them/35 font-display text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-ink-muted"
        >
          {{ block.piece.kind === 'intro' ? $t('reel.intro') : $t('reel.outro') }}
        </div>

        <div
          v-else
          data-testid="reel-shot"
          class="relative h-full overflow-hidden rounded-md bg-us/45 transition-[opacity,filter] duration-150"
          :class="[
            block.piece.clip!.id === selectedId && slide ? 'cursor-grab' : 'cursor-pointer',
            lifted?.id === block.piece.clip!.id ? 'opacity-30' : '',
          ]"
          @pointerdown="onClipDown($event, block)"
          @dblclick.stop="onDouble"
        >
          <div
            v-for="tile in tiles(block)"
            :key="tile.x"
            class="absolute inset-y-0 bg-cover bg-center"
            :style="{ left: `${tile.x}px`, width: `${TILE}px`, backgroundImage: tile.src ? `url(${tile.src})` : undefined }"
          />
          <div class="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/30" />
          <span class="pointer-events-none absolute left-1.5 top-1 font-display text-[0.6875rem] font-bold text-white drop-shadow">
            {{ block.number }}
            <span v-if="block.piece.speed !== 1" class="ml-1 rounded bg-accent px-1 text-[0.5625rem] text-on-brand">{{ block.piece.speed }}×</span>
          </span>
          <span class="pointer-events-none absolute inset-x-1.5 bottom-1 truncate text-[0.625rem] leading-tight text-white/85 drop-shadow">
            {{ captionFor(block.piece.clip!) }}
          </span>

          <!-- Selected: the white frame and its two trim handles. -->
          <template v-if="block.piece.clip!.id === selectedId">
            <div class="pointer-events-none absolute inset-0 rounded-md ring-[3px] ring-inset" :class="slide ? 'ring-accent' : 'ring-white'" />
            <span v-if="slide" class="pointer-events-none absolute right-5 top-1 rounded bg-accent px-1.5 font-display text-[0.5625rem] font-bold uppercase tracking-[0.1em] text-on-brand">⇆ Slide</span>
            <div
              class="absolute inset-y-0 left-0 grid w-3.5 cursor-ew-resize place-items-center rounded-l-md bg-white"
              data-testid="reel-trim-in"
              @pointerdown="onHandleDown($event, block, 'from')"
            >
              <span class="h-5 w-0.5 rounded-full bg-black/50" />
            </div>
            <div
              class="absolute inset-y-0 right-0 grid w-3.5 cursor-ew-resize place-items-center rounded-r-md bg-white"
              data-testid="reel-trim-out"
              @pointerdown="onHandleDown($event, block, 'to')"
            >
              <span class="h-5 w-0.5 rounded-full bg-black/50" />
            </div>
          </template>
        </div>
      </div>

      <div
        v-if="insertX !== null"
        class="pointer-events-none absolute -inset-y-1 w-1 -translate-x-1/2 rounded-full bg-accent shadow-[0_0_10px_var(--ui-accent)]"
        :style="{ left: `${insertX}px` }"
      />
    </div>

    <!-- The shot in hand while reordering. -->
    <div
      v-if="lifted"
      class="pointer-events-none fixed z-50 grid size-14 -translate-x-1/2 place-items-center rounded-lg bg-us font-display text-sm font-bold text-white shadow-2xl ring-2 ring-white"
      :style="{ left: `${lifted.x}px`, top: `${(root?.getBoundingClientRect().top ?? 0) + 20}px` }"
    >
      {{ blocks.find(b => b.piece.clip?.id === lifted!.id)?.number }}
    </div>

    <!-- The playhead stays put; the film moves under it. -->
    <div class="pointer-events-none absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-ink shadow-[0_0_8px_var(--ui-ink)]">
      <span class="absolute -left-[3px] top-0 size-2 rounded-full bg-ink" />
    </div>

    <p v-if="!pieces.length" class="pointer-events-none absolute inset-0 grid place-items-center text-xs text-ink-subtle">
      {{ $t('reel.ribbonEmpty') }}
    </p>
  </div>
</template>

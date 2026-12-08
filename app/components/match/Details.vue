<script setup lang="ts">
import type { BreakInput, DerivedMatch, MatchFormat, WarningCode } from '~~/shared/badminton'
import type { PlayerInfoSource } from '~/utils/players'
import { ChevronDown, Eye, Star, TriangleAlert, Trophy } from '@lucide/vue'
import { matchStats, playerScoring } from '~~/shared/badminton'
import { clubName } from '~~/shared/publish'
import { clubTag } from '~/utils/players'

const props = withDefaults(
  defineProps<{
    derived: DerivedMatch | null
    breaks: readonly BreakInput[]
    format: MatchFormat
    /** Sets to 15 put the interval at 8, sets to 21 at 11: it decides which breaks count. */
    pointsToWin?: number
    names: Record<number, string>
    /** Side labels — "Tim & Adrien", not "Us". */
    sideLabels: Record<number, string>
    slotToPlayerId: Record<number, string | null>
    /** Full roster rows, keyed by player id, for the club and ranks. */
    playerRows: Record<string, PlayerInfoSource>
    /** False blurs the panel: it prints the final score. */
    revealed?: boolean
  }>(),
  { revealed: true, pointsToWin: 21 },
)

const emit = defineEmits<{ reveal: [] }>()

const open = ref(true)

const stats = computed(() =>
  props.derived ? matchStats(props.derived, props.breaks, props.pointsToWin) : null,
)

const scoring = computed(() =>
  props.derived ? playerScoring(props.derived, props.slotToPlayerId) : [],
)

/** Serve set-up is asked for in the tagger now; its warnings are noise here. */
const HIDDEN_WARNINGS: WarningCode[] = ['missing_initial_server', 'ambiguous_set_start']
const warnings = computed(() =>
  (props.derived?.warnings ?? []).filter(w => !HIDDEN_WARNINGS.includes(w.code)),
)

/** Doubles fields 1+2 against 3+4; singles just 1 against 3. */
const sides = computed(() => {
  const slots = props.format === 'doubles' ? [[1, 2], [3, 4]] : [[1], [3]]
  return slots.map((group, i) => {
    const side = (i + 1) as 1 | 2
    return {
      side,
      label: props.sideLabels[side] ?? (i === 0 ? 'Us' : 'Opponents'),
      totals: stats.value?.sides[i] ?? null,
      won: props.derived?.matchWinnerSide === side,
      setsWon: stats.value?.sets.filter(s => s.winnerSide === side).length ?? 0,
      players: group
        .filter(slot => props.names[slot])
        .map((slot) => {
          const playerId = props.slotToPlayerId[slot] ?? null
          const info = playerId ? props.playerRows[playerId] : null
          const row = scoring.value.find(r => r.slot === slot)
          return {
            slot,
            name: props.names[slot]!,
            club: clubTag(clubName(info?.club)),
            ranks: [
              { key: 'S', value: info?.rank_singles },
              { key: 'D', value: info?.rank_doubles },
              { key: 'M', value: info?.rank_mixed },
            ].filter(r => r.value),
            points: row?.pointsScored ?? 0,
            errors: row?.errors ?? 0,
            share: row?.shareOfSide ?? 0,
            highlights: row?.highlights ?? 0,
          }
        }),
    }
  })
})

/** `95` → `1m 35s`. Rally lengths, where a bare count of seconds reads poorly. */
function clock(seconds: number): string {
  const total = Math.round(seconds)
  if (total < 60) return `${total}s`
  return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, '0')}s`
}

const facts = computed(() => {
  const s = stats.value
  if (!s) return []
  return [
    { key: 'rallies', label: 'Rallies', value: String(s.rallies) },
    { key: 'played', label: 'Rally time', value: clock(s.playedSeconds) },
    { key: 'mean', label: 'Average', value: clock(s.meanRallySeconds) },
    { key: 'longest', label: 'Longest', value: s.longestRally ? clock(s.longestRally.seconds) : '—' },
    { key: 'breaks', label: 'Breaks', value: clock(s.breakSeconds) },
    { key: 'lets', label: 'Lets', value: String(s.lets) },
  ]
})

/** Side against side, one bar each: the share of the two totals is the split. */
const versus = computed(() => {
  const s = stats.value
  if (!s) return []
  const errors = (side: 1 | 2) => sides.value[side - 1]!.players.reduce((n, p) => n + p.errors, 0)
  return [
    { key: 'points', label: 'Points won', a: s.sides[0].points, b: s.sides[1].points },
    { key: 'run', label: 'Best run', a: s.sides[0].bestRun, b: s.sides[1].bestRun },
    { key: 'serve', label: 'Won on serve', a: s.sides[0].wonOnServe, b: s.sides[1].wonOnServe },
    { key: 'errors', label: 'Errors', a: errors(1), b: errors(2) },
    { key: 'highlights', label: 'Highlights', a: s.sides[0].highlights, b: s.sides[1].highlights },
  ].filter(m => m.key !== 'highlights' || m.a + m.b > 0)
    // Fewer errors is the better side.
    .map(m => ({ ...m, split: m.a + m.b ? (m.a / (m.a + m.b)) * 100 : 50, ahead: m.a === m.b ? 0 : (m.a > m.b) !== (m.key === 'errors') ? 1 : 2 }))
})

/**
 * The score as it went, one step per point: each side's line climbs when it
 * scores and both drop back to 0 at a set's end. Lets move nothing, so they
 * are left out of the x axis.
 */
/** Stairs (each point a step) or a curve; highlights as stars. Remembered on this device. */
const curve = ref(false)
const showStars = ref(true)
onMounted(() => {
  curve.value = localStorage.getItem('details-graph-curve') === '1'
  showStars.value = localStorage.getItem('details-graph-stars') !== '0'
})
watch(curve, v => localStorage.setItem('details-graph-curve', v ? '1' : '0'))
watch(showStars, v => localStorage.setItem('details-graph-stars', v ? '1' : '0'))

const r1 = (n: number) => Math.round(n * 10) / 10

function stepPath(pts: [number, number][]): string {
  return pts.map(([px, py], i) => (i ? `H${r1(px)}V${r1(py)}` : `M${r1(px)},${r1(py)}`)).join('')
}

/**
 * Monotone cubic (Fritsch–Carlson): a score never goes down, and an ordinary
 * smoothing would overshoot and dip.
 */
function smoothPath(all: [number, number][]): string {
  // Through the points where this side scored (and the set's ends): the
  // plateaus while the other side scores are what makes a line look like stairs.
  const pts = all.filter((p, i) => i === 0 || i === all.length - 1 || p[1] !== all[i - 1]![1])
  const n = pts.length
  if (n < 3) return stepPath(pts)
  const d = pts.slice(1).map(([px, py], i) => (py - pts[i]![1]) / (px - pts[i]![0]))
  const m = pts.map((_, i) => (i === 0 ? d[0]! : i === n - 1 ? d[n - 2]! : d[i - 1]! * d[i]! <= 0 ? 0 : (d[i - 1]! + d[i]!) / 2))
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0
      m[i + 1] = 0
      continue
    }
    const a = m[i]! / d[i]!
    const b = m[i + 1]! / d[i]!
    const h = a * a + b * b
    if (h > 9) {
      m[i] = (3 / Math.sqrt(h)) * a * d[i]!
      m[i + 1] = (3 / Math.sqrt(h)) * b * d[i]!
    }
  }
  let path = `M${r1(pts[0]![0])},${r1(pts[0]![1])}`
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i]!
    const [x1, y1] = pts[i + 1]!
    const t = (x1 - x0) / 3
    path += `C${r1(x0 + t)},${r1(y0 + m[i]! * t)} ${r1(x1 - t)},${r1(y1 - m[i + 1]! * t)} ${r1(x1)},${r1(y1)}`
  }
  return path
}

/** Narrower drawing on a phone, so the labels and lines keep a readable size. */
const W = ref(600)
onMounted(() => {
  const narrow = matchMedia('(max-width: 639px)')
  const fit = () => (W.value = narrow.matches ? 340 : 600)
  fit()
  narrow.addEventListener('change', fit)
  onBeforeUnmount(() => narrow.removeEventListener('change', fit))
})
const H = 210
const PAD = { top: 40, right: 10, bottom: 22, left: 22 }
/** The lead lane under the axis: who was ahead between each point. */
const LANE = 5

const graph = computed(() => {
  const points = (props.derived?.rallyStates ?? []).filter(r => !r.isLet)
  if (!points.length) return null
  const top = Math.max(...points.map(r => Math.max(...r.scoreAfter)), 1)
  const step = (W.value - PAD.left - PAD.right) / points.length
  const x = (i: number) => PAD.left + i * step
  const y = (v: number) => H - PAD.bottom - (v / top) * (H - PAD.top - PAD.bottom)

  // Per set and side, the score after each point: [x, y] in the viewBox.
  const lines: [number, number][][][] = []
  const sets: { number: number, x0: number, x1: number, score: string, won: 1 | 2 | null }[] = []
  const stars: { x: number, y: number, side: 0 | 1 }[] = []
  const lead: { x: number, w: number, side: 0 | 1 }[] = []
  points.forEach((r, i) => {
    const [a, b] = r.scoreAfter
    if (a !== b && !r.endedSet) lead.push({ x: x(i + 1), w: step, side: a > b ? 0 : 1 })
    const first = i === 0 || points[i - 1]!.setNumber !== r.setNumber
    if (first) {
      sets.push({ number: r.setNumber, x0: x(i), x1: x(i), score: '', won: null })
      lines.push([0, 1].map(side => [[x(i), y(r.scoreBefore[side]!)]]))
    }
    const set = sets[sets.length - 1]!
    for (const side of [0, 1] as const) lines[lines.length - 1]![side]!.push([x(i + 1), y(r.scoreAfter[side])])
    set.x1 = x(i + 1)
    set.score = `${r.scoreAfter[0]}–${r.scoreAfter[1]}`
    if (r.isHighlight) {
      const side = r.scoreAfter[0] > r.scoreBefore[0] ? 0 : 1
      stars.push({ x: x(i + 1), y: y(r.scoreAfter[side]), side })
    }
  })
  const draw = curve.value ? smoothPath : stepPath
  const paths = [0, 1].map(side => lines.map(set => draw(set[side]!)).join('')) as [string, string]
  // The same lines closed down to the axis, for the fills.
  const base = r1(y(0))
  const areas = [0, 1].map(side => lines.map((set) => {
    const pts = set[side]!
    return `${draw(pts)}V${base}H${r1(pts[0]![0])}Z`
  }).join('')) as [string, string]
  const ends = lines.flatMap((set, i) => [0, 1].map((side) => {
    const [ex, ey] = set[side]!.at(-1)!
    return { key: `${i}-${side}`, x: ex, y: ey, side: side as 0 | 1 }
  }))
  for (const set of sets) set.won = stats.value?.sets.find(s => s.number === set.number)?.winnerSide ?? null

  const ticks = [0, Math.round(top / 2), top]
  return { points, paths, areas, ends, lead, sets, stars, ticks, x, y, step }
})

const hover = ref<number | null>(null)
const hovered = computed(() => {
  const g = graph.value
  if (!g || hover.value === null) return null
  const r = g.points[hover.value]
  if (!r) return null
  const winner = r.scoreAfter[0] > r.scoreBefore[0] ? 1 : 2
  return {
    x: g.x(hover.value + 1),
    left: `${(g.x(hover.value + 1) / W.value) * 100}%`,
    text: `S${r.setNumber} · ${r.scoreAfter[0]}–${r.scoreAfter[1]}`,
    who: props.sideLabels[winner] ?? '',
  }
})

function onMove(event: PointerEvent) {
  const g = graph.value
  if (!g) return
  const box = (event.currentTarget as SVGElement).getBoundingClientRect()
  const vx = ((event.clientX - box.left) / box.width) * W.value
  hover.value = Math.min(g.points.length - 1, Math.max(0, Math.floor((vx - PAD.left) / g.step)))
}

/** Draw the lines again each time the panel is opened or the shape switched. */
const drawKey = computed(() => `${open.value}-${curve.value}-${props.revealed}`)
</script>

<template>
  <section data-testid="match-details" class="details relative overflow-hidden rounded-2xl glass">
    <h2>
      <button
        type="button"
        data-testid="details-toggle"
        class="flex w-full items-center gap-2 px-5 py-4 text-left sm:px-6"
        :aria-expanded="open"
        aria-controls="match-details-body"
        @click="open = !open"
      >
        <span class="label !text-ink">Match details</span>
        <ChevronDown
          :size="15"
          class="ml-auto shrink-0 text-ink-subtle transition-transform duration-200"
          :class="open ? 'rotate-180' : ''"
          aria-hidden="true"
        />
      </button>
    </h2>

    <div v-show="open" id="match-details-body" class="relative">
      <div :class="revealed ? '' : 'pointer-events-none select-none blur-md'">
        <!-- Scoreboard: the two sides face each other across the sets won. -->
        <div v-if="stats?.sets.length" class="scoreboard relative grid grid-cols-2 items-center gap-x-4 gap-y-5 border-y border-line px-5 py-6 sm:grid-cols-[1fr_auto_1fr] sm:gap-8 sm:px-8 sm:py-8">
          <div
            v-for="s in sides"
            :key="s.side"
            class="min-w-0"
            :class="s.side === 1 ? 'order-2 sm:order-1' : 'order-3 text-right'"
          >
            <p
              class="flex items-center gap-1.5 font-display text-[0.6875rem] font-semibold uppercase tracking-[0.14em]"
              :class="[s.side === 2 && 'justify-end', s.won ? 'text-accent' : 'text-ink-subtle']"
            >
              <Trophy v-if="s.won" :size="12" aria-hidden="true" />
              {{ s.won ? 'Winner' : 'Runner-up' }}
            </p>
            <p
              class="mt-1 font-display text-xl font-bold uppercase leading-none tracking-wide [overflow-wrap:anywhere] sm:text-3xl"
              :class="s.won ? 'text-ink' : 'text-ink-muted'"
            >{{ s.label }}</p>
            <p class="mt-1.5 text-xs text-ink-subtle">
              {{ s.players.map(p => p.name).join(' · ') }}
            </p>
          </div>

          <div class="order-1 col-span-2 flex flex-col items-center sm:order-2 sm:col-span-1">
            <p class="flex items-baseline gap-2 font-display font-bold leading-none tabular-nums sm:gap-3">
              <span class="text-5xl sm:text-7xl" :class="sides[0]!.won ? 'text-accent [text-shadow:0_0_28px_var(--ui-accent-soft)]' : 'text-ink-muted'">{{ sides[0]!.setsWon }}</span>
              <span class="text-2xl text-ink-subtle sm:text-4xl" aria-hidden="true">–</span>
              <span class="text-5xl sm:text-7xl" :class="sides[1]!.won ? 'text-them' : 'text-ink-muted'">{{ sides[1]!.setsWon }}</span>
            </p>
            <ul data-testid="set-scores" class="mt-3 flex gap-1.5">
              <li
                v-for="set in stats.sets"
                :key="set.number"
                class="rounded-md border px-2 py-0.5 font-display text-sm font-bold tabular-nums"
                :class="set.winnerSide === 1 ? 'border-accent/35 bg-accent-soft text-accent' : 'border-line text-ink-muted'"
              >{{ set.score[0] }}–{{ set.score[1] }}</li>
            </ul>
          </div>
        </div>

        <div class="px-5 pb-5 sm:px-6 sm:pb-6">
          <!-- Score flow: each side's line climbs with its points, filled down to the axis; the lane under it says who led. -->
          <figure v-if="graph" data-testid="score-graph" class="pt-5">
            <div class="mb-1 flex flex-wrap items-center gap-4 text-xs text-ink-muted">
              <span class="label">Score flow</span>
              <span class="flex items-center gap-1.5"><span class="h-0.5 w-4 rounded bg-accent" aria-hidden="true" />{{ sideLabels[1] ?? 'Us' }}</span>
              <span class="flex items-center gap-1.5"><span class="h-0.5 w-4 rounded bg-them" aria-hidden="true" />{{ sideLabels[2] ?? 'Opponents' }}</span>
              <div class="ml-auto flex items-center gap-1">
                <div class="flex rounded-md border border-line p-0.5" role="group" aria-label="Line shape">
                  <button
                    v-for="opt in [{ v: false, label: 'Steps' }, { v: true, label: 'Curve' }]"
                    :key="opt.label"
                    type="button"
                    class="rounded px-2 py-0.5 text-[0.6875rem] transition-colors duration-150"
                    :class="curve === opt.v ? 'bg-panel-strong text-ink' : 'text-ink-subtle hover:text-ink'"
                    :aria-pressed="curve === opt.v"
                    @click="curve = opt.v"
                  >{{ opt.label }}</button>
                </div>
                <button
                  type="button"
                  class="flex items-center gap-1 rounded-md border px-2 py-[3px] text-[0.6875rem] transition-colors duration-150"
                  :class="showStars ? 'border-accent/40 text-accent' : 'border-line text-ink-subtle hover:text-ink'"
                  :aria-pressed="showStars"
                  title="Mark the highlights on the lines"
                  @click="showStars = !showStars"
                >
                  <Star :size="11" :fill="showStars ? 'currentColor' : 'none'" aria-hidden="true" /> Highlights
                </button>
              </div>
            </div>
            <div class="relative">
              <svg
                :key="drawKey"
                :viewBox="`0 0 ${W} ${H}`"
                class="block h-auto w-full touch-none overflow-visible"
                role="img"
                :aria-label="`Score by point: ${graph.sets.map(s => `set ${s.number} ${s.score}`).join(', ')}`"
                @pointermove="onMove"
                @pointerleave="hover = null"
              >
                <defs>
                  <linearGradient id="flow-us" x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0" stop-color="var(--ui-accent)" stop-opacity="0.38" />
                    <stop offset="1" stop-color="var(--ui-accent)" stop-opacity="0" />
                  </linearGradient>
                  <linearGradient id="flow-them" x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0" stop-color="var(--ui-them)" stop-opacity="0.16" />
                    <stop offset="1" stop-color="var(--ui-them)" stop-opacity="0" />
                  </linearGradient>
                  <filter id="flow-glow" x="-10%" y="-20%" width="120%" height="140%">
                    <feGaussianBlur stdDeviation="3" />
                  </filter>
                </defs>

                <!-- Each set its own stage: a faint panel, its name and its score above. -->
                <g v-for="(set, i) in graph.sets" :key="set.number">
                  <rect
                    :x="set.x0 + (i ? 3 : 0)"
                    :y="PAD.top - 4"
                    :width="set.x1 - set.x0 - (i ? 3 : 0)"
                    :height="H - PAD.top - PAD.bottom + 4"
                    rx="6"
                    class="fill-panel"
                  />
                  <text :x="set.x0 + (i ? 12 : 8)" :y="PAD.top - 22" class="fill-ink-subtle font-display text-[9px] font-semibold uppercase tracking-[0.14em]">Set {{ set.number }}</text>
                  <text
                    :x="set.x0 + (i ? 12 : 8)"
                    :y="PAD.top - 9"
                    class="font-display text-[15px] font-bold tabular-nums"
                    :class="set.won === 1 ? 'fill-accent' : set.won === 2 ? 'fill-them' : 'fill-ink-muted'"
                  >{{ set.score }}</text>
                </g>

                <g class="text-line" stroke="currentColor" stroke-width="1">
                  <line
                    v-for="t in graph.ticks"
                    :key="t"
                    :x1="PAD.left"
                    :x2="W - PAD.right"
                    :y1="graph.y(t)"
                    :y2="graph.y(t)"
                    :stroke-dasharray="t ? '2 4' : undefined"
                  />
                </g>
                <g class="fill-ink-subtle text-[9px] tabular-nums">
                  <text v-for="t in graph.ticks" :key="t" :x="PAD.left - 6" :y="graph.y(t) + 3" text-anchor="end">{{ t }}</text>
                </g>

                <path :d="graph.areas[1]" fill="url(#flow-them)" class="flow-fill" />
                <path :d="graph.areas[0]" fill="url(#flow-us)" class="flow-fill" />
                <path :d="graph.paths[0]" fill="none" stroke="var(--ui-accent)" stroke-width="4" stroke-linejoin="round" opacity="0.45" filter="url(#flow-glow)" class="flow-line" pathLength="1" />
                <path :d="graph.paths[1]" fill="none" stroke="var(--ui-them)" stroke-width="2" stroke-linejoin="round" stroke-opacity="0.75" class="flow-line" pathLength="1" />
                <path :d="graph.paths[0]" fill="none" stroke="var(--ui-accent)" stroke-width="2.25" stroke-linejoin="round" class="flow-line" pathLength="1" />

                <circle
                  v-for="e in graph.ends"
                  :key="e.key"
                  :cx="e.x"
                  :cy="e.y"
                  r="3.5"
                  :fill="e.side === 0 ? 'var(--ui-accent)' : 'var(--ui-them)'"
                  stroke="var(--ui-bg)"
                  stroke-width="2"
                  class="flow-fill"
                />

                <g v-if="showStars" class="flow-fill">
                  <text
                    v-for="(st, i) in graph.stars"
                    :key="i"
                    :x="st.x"
                    :y="st.y + 3.5"
                    text-anchor="middle"
                    class="text-[11px]"
                    :class="st.side === 0 ? 'fill-accent' : 'fill-ink'"
                    stroke="var(--ui-bg)"
                    stroke-width="2.5"
                    paint-order="stroke"
                  >★</text>
                </g>

                <!-- Who led, point by point. -->
                <rect
                  v-for="(l, i) in graph.lead"
                  :key="`lead-${i}`"
                  :x="l.x"
                  :y="H - PAD.bottom + 8"
                  :width="l.w + 0.3"
                  :height="LANE"
                  :fill="l.side === 0 ? 'var(--ui-accent)' : 'var(--ui-them)'"
                  :fill-opacity="l.side === 0 ? 0.85 : 0.45"
                />

                <line
                  v-if="hovered"
                  :x1="hovered.x"
                  :x2="hovered.x"
                  :y1="PAD.top - 4"
                  :y2="H - PAD.bottom + 8 + LANE"
                  class="text-ink-subtle"
                  stroke="currentColor"
                  stroke-width="1"
                  stroke-dasharray="2 2"
                />
              </svg>
              <div
                v-if="hovered"
                class="pointer-events-none absolute top-0 -translate-x-1/2 whitespace-nowrap rounded-md border border-line bg-panel-solid px-2 py-1 text-xs shadow-[var(--ui-shadow)]"
                :style="{ left: hovered.left }"
              >
                <span class="font-display font-bold tabular-nums text-ink">{{ hovered.text }}</span>
                <span class="ml-1.5 text-ink-subtle">{{ hovered.who }}</span>
              </div>
            </div>
          </figure>

          <!-- The match in numbers. -->
          <dl v-if="facts.length" class="mt-6 grid grid-cols-3 overflow-hidden rounded-xl border border-line sm:grid-cols-6">
            <div
              v-for="f in facts"
              :key="f.key"
              class="-mb-px -mr-px border-b border-r border-line px-3 py-3 sm:py-4"
            >
              <dt class="font-display text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-ink-subtle">{{ f.label }}</dt>
              <dd class="mt-1 font-display text-2xl font-bold leading-none tabular-nums text-ink">{{ f.value }}</dd>
            </div>
          </dl>

          <!-- Head to head: each total split between the two sides. -->
          <div v-if="versus.length" class="mt-7">
            <h3 class="label">Head to head</h3>
            <ul class="mt-3 space-y-3.5">
              <li v-for="m in versus" :key="m.key">
                <div class="flex items-baseline justify-between font-display tabular-nums">
                  <span class="text-lg font-bold leading-none" :class="m.ahead === 1 ? 'text-accent' : 'text-ink-muted'">{{ m.a }}</span>
                  <span class="text-[0.6875rem] font-semibold uppercase tracking-[0.12em] text-ink-subtle">{{ m.label }}</span>
                  <span class="text-lg font-bold leading-none" :class="m.ahead === 2 ? 'text-ink' : 'text-ink-muted'">{{ m.b }}</span>
                </div>
                <div class="mt-1.5 flex h-1.5 gap-1" aria-hidden="true">
                  <span class="rounded-full" :class="m.ahead === 1 ? 'bg-accent' : 'bg-accent/45'" :style="{ width: `${m.split}%` }" />
                  <span class="rounded-full" :class="m.ahead === 2 ? 'bg-them/80' : 'bg-them/35'" :style="{ width: `${100 - m.split}%` }" />
                </div>
              </li>
            </ul>
          </div>

          <!-- The players, side by side: their share of the side's points. -->
          <div data-testid="players-table" class="mt-8 grid gap-6 sm:grid-cols-2 sm:gap-8">
            <div v-for="s in sides" :key="s.side" :data-testid="`side-${s.side}`">
              <div class="flex items-baseline justify-between border-b border-line pb-2">
                <h3 class="flex items-center gap-1.5 font-display text-sm font-bold uppercase tracking-wide" :class="s.won ? 'text-accent' : 'text-ink-muted'">
                  <Trophy v-if="s.won" :size="13" aria-hidden="true" />
                  {{ s.label }}
                </h3>
                <span class="font-display text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-ink-subtle">
                  <span :title="$t('match.pointsScored')">Pts</span> · <span title="Points lost on this player's error">Err</span>
                </span>
              </div>
              <ul>
                <li v-for="p in s.players" :key="p.slot" class="border-b border-line/60 py-3 last:border-b-0">
                  <div class="flex items-center gap-3">
                    <div class="min-w-0 flex-1">
                      <p class="truncate font-medium text-ink">{{ p.name }}</p>
                      <p class="mt-1 flex flex-wrap items-center gap-1">
                        <span v-if="p.club" class="rounded bg-panel-strong px-1.5 py-px font-display text-[0.625rem] font-bold uppercase tracking-wider text-ink-muted">{{ p.club }}</span>
                        <span
                          v-for="r in p.ranks"
                          :key="r.key"
                          class="rounded border border-line px-1 py-px font-display text-[0.625rem] font-semibold tabular-nums text-ink-muted"
                        ><span class="text-ink-subtle">{{ r.key }}</span> {{ r.value }}</span>
                        <span v-if="p.highlights" class="flex items-center gap-0.5 font-display text-[0.625rem] font-bold text-accent">
                          <Star :size="10" fill="currentColor" aria-hidden="true" />{{ p.highlights }}
                        </span>
                      </p>
                    </div>
                    <p class="shrink-0 text-right font-display tabular-nums leading-none">
                      <span class="text-3xl font-bold text-ink">{{ p.points }}</span>
                      <span class="ml-2 text-base font-semibold text-ink-subtle">{{ p.errors }}</span>
                    </p>
                  </div>
                  <div class="mt-2 h-1 overflow-hidden rounded-full bg-line" :title="`${Math.round(p.share * 100)}% of the side's points`">
                    <span
                      class="block h-full rounded-full"
                      :class="s.side === 1 ? 'bg-accent' : 'bg-them/70'"
                      :style="{ width: `${Math.round(p.share * 100)}%` }"
                    />
                  </div>
                </li>
              </ul>
            </div>
          </div>

          <ul v-if="warnings.length" data-testid="details-warnings" class="mt-6 space-y-1.5">
            <li
              v-for="(warning, i) in warnings"
              :key="i"
              class="flex items-start gap-2 rounded-lg border border-accent/35 bg-accent-soft px-3 py-2 text-xs text-accent"
            >
              <TriangleAlert :size="13" class="mt-px shrink-0" aria-hidden="true" />
              {{ warning.message }}
            </li>
          </ul>
        </div>
      </div>

      <!-- The panel prints the final score, so it stays behind the same click
           as the result tag above the video. -->
      <div v-if="!revealed" class="absolute inset-0 grid place-items-center">
        <button
          type="button"
          data-testid="details-reveal"
          class="btn btn-ghost btn-sm"
          @click="emit('reveal')"
        >
          <Eye :size="14" aria-hidden="true" />
          {{ $t('match.reveal') }}
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* The scoreboard sits on a crimson wash from the winning side. */
.scoreboard {
  background:
    radial-gradient(60% 140% at 0% 50%, var(--ui-accent-soft), transparent 70%),
    linear-gradient(180deg, var(--ui-panel), transparent);
}

/* One moment: the lines draw themselves in, the fills and dots follow. */
.flow-line {
  stroke-dasharray: 1;
  stroke-dashoffset: 1;
  animation: flow-draw 1.4s cubic-bezier(0.16, 1, 0.3, 1) 0.1s forwards;
}
.flow-fill {
  opacity: 0;
  animation: flow-show 0.6s ease-out 0.9s forwards;
}
@keyframes flow-draw { to { stroke-dashoffset: 0; } }
@keyframes flow-show { to { opacity: 1; } }

@media (prefers-reduced-motion: reduce) {
  .flow-line, .flow-fill { animation: none; stroke-dashoffset: 0; opacity: 1; }
}
</style>

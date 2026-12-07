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

const W = 600
const H = 150
const PAD = { top: 18, right: 8, bottom: 16, left: 22 }

const graph = computed(() => {
  const points = (props.derived?.rallyStates ?? []).filter(r => !r.isLet)
  if (!points.length) return null
  const top = Math.max(...points.map(r => Math.max(...r.scoreAfter)), 1)
  const step = (W - PAD.left - PAD.right) / points.length
  const x = (i: number) => PAD.left + i * step
  const y = (v: number) => H - PAD.bottom - (v / top) * (H - PAD.top - PAD.bottom)

  // Per set and side, the score after each point: [x, y] in the viewBox.
  const lines: [number, number][][][] = []
  const sets: { number: number, x0: number, x1: number, score: string, won: 1 | 2 | null }[] = []
  const stars: { x: number, y: number, side: 0 | 1 }[] = []
  points.forEach((r, i) => {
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
  for (const set of sets) set.won = stats.value?.sets.find(s => s.number === set.number)?.winnerSide ?? null

  const ticks = [0, Math.round(top / 2), top]
  return { points, paths, sets, stars, ticks, x, y, step }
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
    left: `${(g.x(hover.value + 1) / W) * 100}%`,
    text: `S${r.setNumber} · ${r.scoreAfter[0]}–${r.scoreAfter[1]}`,
    who: props.sideLabels[winner] ?? '',
  }
})

function onMove(event: PointerEvent) {
  const g = graph.value
  if (!g) return
  const box = (event.currentTarget as SVGElement).getBoundingClientRect()
  const vx = ((event.clientX - box.left) / box.width) * W
  hover.value = Math.min(g.points.length - 1, Math.max(0, Math.floor((vx - PAD.left) / g.step)))
}

const TH = 'pb-1.5 font-display text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-ink-subtle'
</script>

<template>
  <section data-testid="match-details" class="relative overflow-hidden rounded-2xl p-5 glass sm:p-6">
    <h2>
      <button
        type="button"
        data-testid="details-toggle"
        class="-m-1 flex w-full items-center gap-2 p-1 text-left"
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

    <div v-show="open" id="match-details-body" class="relative mt-4">
      <div :class="revealed ? '' : 'pointer-events-none select-none blur-md'">
        <!-- Score flow: two step lines, one per side, restarting each set. -->
        <figure v-if="graph" data-testid="score-graph" class="border-t border-line pt-4">
          <div class="mb-2 flex flex-wrap items-center gap-4 text-xs text-ink-muted">
            <span class="flex items-center gap-1.5"><span class="h-0.5 w-4 rounded bg-accent" aria-hidden="true" />{{ sideLabels[1] ?? 'Us' }}</span>
            <span class="flex items-center gap-1.5"><span class="h-0.5 w-4 rounded bg-ink-muted" aria-hidden="true" />{{ sideLabels[2] ?? 'Opponents' }}</span>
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
              :viewBox="`0 0 ${W} ${H}`"
              class="block h-auto w-full touch-none"
              role="img"
              :aria-label="`Score by point: ${graph.sets.map(s => `set ${s.number} ${s.score}`).join(', ')}`"
              @pointermove="onMove"
              @pointerleave="hover = null"
            >
              <g class="text-line" stroke="currentColor" stroke-width="1">
                <line
                  v-for="t in graph.ticks"
                  :key="t"
                  :x1="PAD.left"
                  :x2="W - PAD.right"
                  :y1="graph.y(t)"
                  :y2="graph.y(t)"
                  :stroke-dasharray="t ? '2 3' : undefined"
                />
              </g>
              <g class="fill-ink-subtle text-[9px] tabular-nums">
                <text v-for="t in graph.ticks" :key="t" :x="PAD.left - 5" :y="graph.y(t) + 3" text-anchor="end">{{ t }}</text>
              </g>
              <g v-for="(set, i) in graph.sets" :key="set.number">
                <line
                  v-if="i > 0"
                  :x1="set.x0"
                  :x2="set.x0"
                  :y1="PAD.top - 6"
                  :y2="H - PAD.bottom"
                  class="text-line-strong"
                  stroke="currentColor"
                  stroke-width="1"
                />
                <text
                  :x="(set.x0 + set.x1) / 2"
                  :y="PAD.top - 8"
                  text-anchor="middle"
                  class="font-display text-[10px] font-bold tabular-nums"
                  :class="set.won === 1 ? 'fill-accent' : 'fill-ink-muted'"
                >S{{ set.number }} {{ set.score }}</text>
              </g>
              <path :d="graph.paths[1]" fill="none" class="text-ink-muted" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
              <path :d="graph.paths[0]" fill="none" class="text-accent" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
              <g v-if="showStars">
                <text
                  v-for="(st, i) in graph.stars"
                  :key="i"
                  :x="st.x"
                  :y="st.y + 3.5"
                  text-anchor="middle"
                  class="text-[11px]"
                  :class="st.side === 0 ? 'fill-accent' : 'fill-ink'"
                  stroke="var(--ui-bg, #000)"
                  stroke-width="2.5"
                  paint-order="stroke"
                >★</text>
              </g>
              <line
                v-if="hovered"
                :x1="hovered.x"
                :x2="hovered.x"
                :y1="PAD.top"
                :y2="H - PAD.bottom"
                class="text-ink-subtle"
                stroke="currentColor"
                stroke-width="1"
              />
            </svg>
            <div
              v-if="hovered"
              class="pointer-events-none absolute top-0 -translate-x-1/2 whitespace-nowrap rounded-md border border-line bg-bg px-2 py-1 text-xs shadow-sm"
              :style="{ left: hovered.left }"
            >
              <span class="font-display font-bold tabular-nums text-ink">{{ hovered.text }}</span>
              <span class="ml-1.5 text-ink-subtle">{{ hovered.who }}</span>
            </div>
          </div>
        </figure>

        <!-- Sets and the match's numbers, one compact strip. -->
        <div v-if="stats?.sets.length" class="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-line pt-4">
          <ul data-testid="set-scores" class="flex flex-wrap gap-1.5">
            <li
              v-for="set in stats.sets"
              :key="set.number"
              class="rounded-md border px-2 py-0.5 font-display text-sm font-bold tabular-nums"
              :class="set.winnerSide === 1
                ? 'border-accent/35 bg-accent-soft text-accent'
                : 'border-line text-ink-muted'"
            >
              <span class="mr-1 text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-ink-subtle">S{{ set.number }}</span>{{ set.score[0] }}–{{ set.score[1] }}
            </li>
          </ul>
          <dl class="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <div v-for="f in facts" :key="f.key" class="flex items-baseline gap-1.5">
              <dt class="text-[0.6875rem] uppercase tracking-[0.08em] text-ink-subtle">{{ f.label }}</dt>
              <dd class="font-display font-bold tabular-nums text-ink">{{ f.value }}</dd>
            </div>
          </dl>
        </div>

        <div class="mt-4 overflow-x-auto border-t border-line pt-4">
          <table data-testid="players-table" class="w-full text-sm">
            <thead>
              <tr>
                <th :class="TH" class="text-left">{{ $t('match.player') }}</th>
                <th :class="TH" class="text-left">Club</th>
                <th :class="TH" class="text-left">Ranks</th>
                <th :class="TH" class="text-right" :title="$t('match.pointsScored')">Pts</th>
                <th :class="TH" class="text-right" title="Points lost on this player's error">Err</th>
              </tr>
            </thead>
            <tbody v-for="s in sides" :key="s.side" :data-testid="`side-${s.side}`">
              <tr class="border-t border-line">
                <td colspan="3" class="pb-1 pt-2.5">
                  <span class="flex items-center gap-1.5 font-display text-xs font-bold uppercase tracking-wide" :class="s.won ? 'text-accent' : 'text-ink-muted'">
                    <Trophy v-if="s.won" :size="12" aria-hidden="true" />
                    {{ s.label }}
                  </span>
                </td>
                <td class="pb-1 pt-2.5 text-right font-display font-bold tabular-nums" :class="s.won ? 'text-accent' : 'text-ink-muted'">
                  {{ s.totals?.points ?? 0 }}
                </td>
                <td />
              </tr>
              <tr v-for="p in s.players" :key="p.slot" class="border-t border-line/50">
                <td class="py-1.5 pr-3 font-medium text-ink">{{ p.name }}</td>
                <td class="py-1.5 pr-3 font-mono text-xs text-ink-muted">{{ p.club ?? '—' }}</td>
                <td class="py-1.5 pr-3">
                  <span class="flex flex-wrap gap-1">
                    <span
                      v-for="r in p.ranks"
                      :key="r.key"
                      class="rounded border border-line px-1 py-px text-[0.625rem] tabular-nums text-ink-muted"
                    ><span class="text-ink-subtle">{{ r.key }}</span> {{ r.value }}</span>
                    <span v-if="!p.ranks.length" class="text-ink-subtle">—</span>
                  </span>
                </td>
                <td class="py-1.5 text-right font-semibold tabular-nums text-ink">{{ p.points }}</td>
                <td class="py-1.5 pl-3 text-right tabular-nums text-ink-muted">{{ p.errors }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <ul v-if="warnings.length" data-testid="details-warnings" class="mt-5 space-y-1.5">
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

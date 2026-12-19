<script setup lang="ts">
import type { HeadToHead } from './Detail.vue'
import type { TournamentRow } from '~/utils/tournamentView'
import { ChevronDown, Sparkles } from '@lucide/vue'

/**
 * One tournament: a grid row on a wide screen (columns follow the toolbar's
 * Columns toggles), a card on a phone. Click anywhere to open the detail.
 */
const props = defineProps<{
  row: TournamentRow
  open: boolean
  visible: Record<string, boolean>
  template: string
  h2h: Map<string, HeadToHead>
  names: Record<string, string>
}>()
defineEmits<{ toggle: [] }>()

const STATE: Record<TournamentRow['state'], { label: string, cls: string }> = {
  open: { label: 'Open', cls: 'bg-brand text-on-brand border-transparent shadow-[0_0_16px_-6px_var(--ui-accent)]' },
  waitlist: { label: 'Waiting list', cls: 'border-accent/60 text-accent bg-accent-soft' },
  soon: { label: 'Opens soon', cls: 'border-dashed border-line-strong text-ink' },
  ongoing: { label: 'This weekend', cls: 'border-transparent bg-ink text-bg' },
  closed: { label: 'Closed', cls: 'border-line text-ink-subtle' },
  past: { label: 'Played', cls: 'border-transparent text-ink-subtle' },
  unknown: { label: '—', cls: 'border-transparent text-ink-subtle' },
}

const date = computed(() => {
  const d = new Date(`${props.row.start}T12:00`)
  const end = new Date(`${props.row.end}T12:00`)
  return {
    day: d.getDate(),
    end: props.row.end !== props.row.start ? end.getDate() : null,
    month: d.toLocaleString('fr-FR', { month: 'short' }).replace('.', ''),
    weekday: d.toLocaleString('fr-FR', { weekday: 'short' }).replace('.', ''),
  }
})

const when = computed(() => {
  const r = props.row
  if (r.state === 'past') return `${-r.inDays} d ago`
  if (r.state === 'soon' && r.opensInDays != null) return r.opensInDays <= 1 ? 'opens tomorrow' : `opens in ${r.opensInDays} d`
  if ((r.state === 'open' || r.state === 'waitlist') && r.closesInDays != null) {
    return r.closesInDays <= 1 ? 'closes today' : `closes in ${r.closesInDays} d`
  }
  return r.inDays > 0 ? `in ${r.inDays} d` : ''
})

const urgent = computed(() => (props.row.state === 'open' || props.row.state === 'waitlist') && (props.row.closesInDays ?? 99) <= 7)

const fill = computed(() => {
  const { players, capacity } = props.row
  if (players == null || !capacity) return null
  return { pct: Math.min(100, (players / capacity) * 100), over: players >= capacity, label: `${players}/${capacity}` }
})

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`)

/** Events one of us is entered in: DH/SH/MX from the discipline, SD/DD from Badnet's status. */
const ourEvents = computed(() => new Set(props.row.ours.flatMap(o => o.regs.map((r) => {
  const named = /^(SH|SD|DH|DD|MX)\b/.exec(r.status.toUpperCase())?.[1]
  return named ?? { S: 'SH', D: 'DH', M: 'MX' }[r.discipline]
}))))

/** Mounted on first open and kept, so closing animates instead of blanking. */
const mounted = ref(props.open)
watch(() => props.open, (v) => { if (v) mounted.value = true })

/** One letter per one of us; filled when registered, dashed when queued. */
const badges = computed(() => props.row.ours.map(o => ({
  key: o.licence,
  letter: o.name[0],
  state: o.regs.length === 0 ? 'none' : o.regs.some(r => r.waiting !== null) ? 'queued' : 'in',
  title: o.regs.length
    ? `${o.name}: ${o.regs.map(r => `${r.status}${r.partner ? ` with ${r.partner}` : ''}${r.waiting ? ` (waiting #${r.waiting})` : ''}`).join(', ')}`
    : `${o.name}: not registered`,
})))
</script>

<template>
  <article
    class="t-row group border-b border-line last:border-b-0"
    :class="[open ? 'bg-panel-strong' : '', row.state === 'past' ? 'opacity-60' : '']"
  >
    <button
      type="button"
      class="relative block w-full text-left transition-colors duration-200 hover:bg-panel-strong focus-visible:bg-panel-strong"
      :aria-expanded="open"
      @click="$emit('toggle')"
    >
      <!-- Our tournaments carry a crimson edge. -->
      <span v-if="row.registered" class="absolute inset-y-2 left-0 w-0.5 rounded-full bg-accent shadow-[0_0_10px_var(--ui-accent)]" aria-hidden="true" />

      <!-- Wide: a grid row -->
      <div class="hidden items-center gap-3 px-4 py-3 lg:grid" :style="{ gridTemplateColumns: template }">
        <div v-if="visible.date" class="flex items-center gap-2.5">
          <div class="grid w-11 shrink-0 place-items-center rounded-lg border border-line bg-panel py-1 leading-none">
            <span class="font-display text-lg font-bold tabular-nums">{{ date.day }}<span v-if="date.end" class="text-xs text-ink-subtle">–{{ date.end }}</span></span>
            <span class="mt-0.5 text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-ink-subtle">{{ date.month }}</span>
          </div>
          <span class="text-xs text-ink-subtle">{{ date.weekday }}</span>
        </div>

        <div class="min-w-0">
          <p class="flex items-center gap-1.5 truncate font-semibold text-ink transition-colors duration-200 group-hover:text-accent">
            <Sparkles v-if="row.fresh" :size="13" class="shrink-0 text-accent" aria-label="Opened in the last 48 hours" />
            <span class="truncate" :title="row.name">{{ row.name }}</span>
          </p>
          <p class="truncate text-xs text-ink-subtle">
            {{ row.city }}<span v-if="row.km != null"> · {{ row.km }} km</span><span v-if="row.department"> · {{ row.department }}</span>
          </p>
        </div>

        <div v-if="visible.reg" class="min-w-0">
          <span class="inline-flex items-center rounded-full border px-2 py-0.5 text-[0.6875rem] font-bold uppercase tracking-[0.08em]" :class="STATE[row.state].cls">
            {{ STATE[row.state].label }}
          </span>
          <p class="mt-0.5 truncate text-xs tabular-nums" :class="urgent ? 'font-semibold text-accent' : 'text-ink-subtle'">
            {{ when }}
          </p>
        </div>

        <div v-if="visible.fill" class="min-w-0">
          <template v-if="fill">
            <div class="flex justify-between text-xs tabular-nums">
              <span :class="fill.over ? 'font-semibold text-accent' : 'text-ink-muted'">{{ fill.label }}</span>
              <span v-if="row.waitlist" class="text-accent">+{{ row.waitlist }}</span>
            </div>
            <div class="mt-1 h-1 overflow-hidden rounded-full bg-line">
              <div class="t-fill h-full rounded-full" :class="fill.over ? 'bg-brand' : 'bg-ink-subtle'" :style="{ '--w': fill.pct / 100 }" />
            </div>
          </template>
          <span v-else class="text-xs text-ink-subtle">—</span>
        </div>

        <div v-if="visible.events" class="flex flex-wrap gap-1">
          <span
            v-for="e in row.events"
            :key="e"
            class="rounded px-1 font-mono text-[0.6875rem] font-semibold"
            :class="ourEvents.has(e) ? 'bg-brand text-on-brand' : 'text-ink-muted'"
          >{{ e }}</span>
        </div>

        <p v-if="visible.series" class="truncate text-xs text-ink-muted" :title="row.sublevels.join(', ')">
          {{ row.sublevels.length ? `${row.sublevels.at(-1)} → ${row.sublevels[0]}` : '—' }}
        </p>

        <p v-if="visible.format" class="truncate text-xs" :class="row.formatSure ? 'text-ink' : 'text-ink-subtle'">
          {{ { 'single-pool': 'Pool', 'pools-ko': 'Pools + KO', 'ko': 'KO', 'unknown': '—' }[row.format] }}<span v-if="!row.formatSure && row.format !== 'unknown'">?</span>
        </p>

        <p v-if="visible.stake" class="text-xs tabular-nums" :class="row.coefficient > 1 ? 'font-bold text-accent' : row.coefficient < 1 ? 'text-ink-subtle line-through' : 'text-ink-muted'">
          ×{{ row.coefficient }}
        </p>

        <div v-if="visible.points" class="text-right">
          <template v-if="row.pick">
            <p class="font-display text-xl font-bold leading-none tabular-nums" :class="row.pick.expected > 0 ? 'text-accent' : 'text-ink-muted'">
              {{ signed(row.pick.expected) }}
            </p>
            <p class="mt-0.5 text-[0.6875rem] text-ink-subtle tabular-nums">
              <span class="font-mono">{{ row.pick.event }}</span> · max {{ signed(row.pick.best) }}
            </p>
          </template>
          <span v-else class="text-xs text-ink-subtle">—</span>
        </div>

        <p v-if="visible.price" class="text-right text-sm tabular-nums text-ink-muted">
          {{ row.price != null ? `${row.price} €` : '—' }}
        </p>

        <div v-if="visible.us" class="flex justify-end gap-1">
          <span
            v-for="b in badges"
            :key="b.key"
            class="grid size-6 place-items-center rounded-full text-[0.6875rem] font-bold"
            :class="{
              'bg-brand text-on-brand shadow-[0_0_10px_-3px_var(--ui-accent)]': b.state === 'in',
              'border border-dashed border-accent text-accent': b.state === 'queued',
              'border border-line text-ink-subtle/50': b.state === 'none',
            }"
            :title="b.title"
            :aria-label="b.title"
          >{{ b.letter }}</span>
        </div>

        <ChevronDown :size="16" class="justify-self-end text-ink-subtle transition-transform duration-300 ease-brand" :class="open ? 'rotate-180 text-accent' : ''" aria-hidden="true" />
      </div>

      <!-- Phone: a card -->
      <div class="flex gap-3 px-3.5 py-3 lg:hidden">
        <div class="grid h-fit w-12 shrink-0 place-items-center rounded-lg border border-line bg-panel py-1.5 leading-none">
          <span class="font-display text-xl font-bold tabular-nums">{{ date.day }}</span>
          <span class="mt-0.5 text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-ink-subtle">{{ date.month }}</span>
        </div>
        <div class="min-w-0 flex-1">
          <div class="flex items-start justify-between gap-2">
            <p class="min-w-0 font-semibold leading-snug text-ink">
              <Sparkles v-if="row.fresh" :size="13" class="mr-1 inline text-accent" aria-label="Opened in the last 48 hours" />{{ row.name }}
            </p>
            <div v-if="row.pick" class="shrink-0 text-right">
              <p class="font-display text-lg font-bold leading-none tabular-nums" :class="row.pick.expected > 0 ? 'text-accent' : 'text-ink-muted'">
                {{ signed(row.pick.expected) }}
              </p>
              <p class="font-mono text-[0.625rem] text-ink-subtle">
                {{ row.pick.event }}
              </p>
            </div>
          </div>
          <p class="mt-0.5 text-xs text-ink-subtle">
            {{ row.city }}<span v-if="row.km != null"> · {{ row.km }} km</span><span v-if="row.price != null"> · {{ row.price }} €</span>
          </p>
          <div class="mt-2 flex flex-wrap items-center gap-1.5">
            <span class="inline-flex items-center rounded-full border px-2 py-0.5 text-[0.625rem] font-bold uppercase tracking-[0.08em]" :class="STATE[row.state].cls">
              {{ STATE[row.state].label }}
            </span>
            <span class="text-xs tabular-nums" :class="urgent ? 'font-semibold text-accent' : 'text-ink-subtle'">{{ when }}</span>
            <span v-if="fill" class="text-xs tabular-nums" :class="fill.over ? 'text-accent' : 'text-ink-subtle'">· {{ fill.label }}</span>
            <span class="ml-auto flex gap-1">
              <span
                v-for="b in badges.filter(x => x.state !== 'none')"
                :key="b.key"
                class="grid size-5 place-items-center rounded-full text-[0.625rem] font-bold"
                :class="b.state === 'in' ? 'bg-brand text-on-brand' : 'border border-dashed border-accent text-accent'"
                :aria-label="b.title"
              >{{ b.letter }}</span>
            </span>
          </div>
        </div>
      </div>
    </button>

    <!-- Detail: grid-rows 0fr → 1fr; mounted on first open, then kept. -->
    <div class="grid transition-[grid-template-rows] duration-500 ease-brand" :class="open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'">
      <div class="min-h-0 overflow-hidden">
        <LazyTournamentDetail v-if="mounted" :row="row" :h2h="h2h" :names="names" class="border-t border-line" />
      </div>
    </div>
  </article>
</template>

<style scoped>
.t-fill {
  width: 100%;
  transform: scaleX(var(--w));
  transform-origin: left;
  transition: transform 600ms var(--ease-brand);
}
</style>

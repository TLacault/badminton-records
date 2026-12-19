<script setup lang="ts">
import type { Event } from '~~/shared/tournaments'
import type { Filters, SortKey, StateFilter } from '~/utils/tournamentView'
import { ArrowDownWideNarrow, ArrowUpNarrowWide, ChevronDown, Columns3, RotateCcw, Search, SlidersHorizontal, X } from '@lucide/vue'
import { defaultFilters, EVENTS } from '~/utils/tournamentView'

/**
 * Search, quick state chips and sort on one line; everything else (distance,
 * events, stake, columns) folds into an Options panel, as on Extreme Tracker.
 */
export interface Column { key: string, label: string }

const props = defineProps<{ columns: Column[], shown: number, total: number }>()
const filters = defineModel<Filters>('filters', { required: true })
const sort = defineModel<{ key: SortKey, dir: 'asc' | 'desc' }>('sort', { required: true })
const visible = defineModel<Record<string, boolean>>('visible', { required: true })

const open = ref(false)

const STATES: { key: StateFilter, label: string }[] = [
  { key: 'open', label: 'Open' },
  { key: 'soon', label: 'Opening soon' },
  { key: 'waitlist', label: 'Waiting list' },
  { key: 'closed', label: 'Closed' },
  { key: 'ongoing', label: 'This weekend' },
  { key: 'past', label: 'Played' },
]

const SORTS: { key: SortKey, label: string }[] = [
  { key: 'date', label: 'Date' },
  { key: 'closes', label: 'Closing first' },
  { key: 'points', label: 'Points' },
  { key: 'distance', label: 'Distance' },
  { key: 'price', label: 'Price' },
  { key: 'fill', label: 'Fill' },
  { key: 'stake', label: 'Stake' },
  { key: 'name', label: 'Name' },
]

const DISTANCES = [30, 60, 100, 200, null] as const

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter(v => v !== value) : [...list, value]
}

const optionCount = computed(() => {
  const d = defaultFilters()
  const f = filters.value
  return [
    f.maxKm !== d.maxKm,
    f.events.length > 0,
    f.hideLowStake !== d.hideLowStake,
    f.onlyEligible !== d.onlyEligible,
  ].filter(Boolean).length
})

function reset() {
  filters.value = defaultFilters()
  visible.value = Object.fromEntries(props.columns.map(c => [c.key, true]))
}
</script>

<template>
  <div class="rounded-2xl glass p-2.5 sm:p-3">
    <div class="flex flex-wrap items-center gap-2">
      <label class="relative min-w-0 flex-1 basis-56">
        <span class="sr-only">Search tournaments</span>
        <Search :size="15" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-subtle" aria-hidden="true" />
        <input
          v-model="filters.q"
          type="search"
          placeholder="Name, town, club…"
          class="field !min-h-10 pl-9 !text-[0.9375rem]"
        >
      </label>

      <div class="flex items-center gap-1.5">
        <label class="sr-only" for="t-sort">Sort by</label>
        <select id="t-sort" v-model="sort.key" class="field !min-h-10 !w-auto cursor-pointer !py-0 pr-8 !text-sm font-semibold">
          <option v-for="s in SORTS" :key="s.key" :value="s.key">
            {{ s.label }}
          </option>
        </select>
        <button
          type="button"
          class="grid size-10 place-items-center rounded-xl border border-line bg-panel text-ink-muted transition-[color,border-color,transform] duration-200 ease-brand hover:border-accent/50 hover:text-accent active:scale-95"
          :aria-label="sort.dir === 'asc' ? 'Ascending, switch to descending' : 'Descending, switch to ascending'"
          @click="sort.dir = sort.dir === 'asc' ? 'desc' : 'asc'"
        >
          <component :is="sort.dir === 'asc' ? ArrowUpNarrowWide : ArrowDownWideNarrow" :size="16" aria-hidden="true" />
        </button>
      </div>

      <button
        type="button"
        class="btn btn-sm btn-ghost !min-h-10"
        :aria-expanded="open"
        aria-controls="t-options"
        @click="open = !open"
      >
        <SlidersHorizontal :size="14" aria-hidden="true" />
        Options
        <span v-if="optionCount" class="grid size-5 place-items-center rounded-full bg-brand text-[0.6875rem] font-bold text-on-brand tabular-nums">{{ optionCount }}</span>
        <ChevronDown :size="14" class="transition-transform duration-300 ease-brand" :class="open ? 'rotate-180' : ''" aria-hidden="true" />
      </button>
    </div>

    <div class="mt-2.5 flex flex-wrap items-center gap-1.5" role="group" aria-label="Registration state">
      <button
        v-for="s in STATES"
        :key="s.key"
        type="button"
        class="chip"
        :class="filters.states.includes(s.key) ? 'chip-on' : ''"
        :aria-pressed="filters.states.includes(s.key)"
        @click="filters.states = toggle(filters.states, s.key)"
      >
        {{ s.label }}
      </button>
      <span class="mx-1 hidden h-5 w-px bg-line sm:block" aria-hidden="true" />
      <button
        type="button"
        class="chip"
        :class="filters.onlyOurs ? 'chip-on' : ''"
        :aria-pressed="filters.onlyOurs"
        @click="filters.onlyOurs = !filters.onlyOurs"
      >
        We're in
      </button>
      <span class="ml-auto pl-2 text-xs text-ink-subtle tabular-nums">{{ shown }} / {{ total }}</span>
    </div>

    <!-- Grid-rows 0fr → 1fr: the panel opens to its own height, no measuring. -->
    <div
      id="t-options"
      class="grid transition-[grid-template-rows,opacity] duration-400 ease-brand"
      :class="open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'"
      :inert="!open"
    >
      <div class="min-h-0 overflow-hidden">
        <div class="mt-3 grid gap-4 border-t border-line pt-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <span class="label">Distance from Talence</span>
            <div class="mt-2 flex flex-wrap gap-1.5">
              <button
                v-for="d in DISTANCES"
                :key="String(d)"
                type="button"
                class="chip"
                :class="filters.maxKm === d ? 'chip-on' : ''"
                :aria-pressed="filters.maxKm === d"
                @click="filters.maxKm = d"
              >
                {{ d == null ? 'Any' : `≤ ${d} km` }}
              </button>
            </div>
          </div>
          <div>
            <span class="label">Events</span>
            <div class="mt-2 flex flex-wrap gap-1.5">
              <button
                v-for="e in EVENTS"
                :key="e"
                type="button"
                class="chip font-mono"
                :class="filters.events.includes(e as Event) ? 'chip-on' : ''"
                :aria-pressed="filters.events.includes(e as Event)"
                @click="filters.events = toggle(filters.events, e as Event)"
              >
                {{ e }}
              </button>
            </div>
          </div>
          <div>
            <span class="label">Field</span>
            <div class="mt-2 flex flex-wrap gap-1.5">
              <button type="button" class="chip" :class="filters.onlyEligible ? 'chip-on' : ''" :aria-pressed="filters.onlyEligible" @click="filters.onlyEligible = !filters.onlyEligible">
                Seniors only
              </button>
              <button type="button" class="chip" :class="filters.hideLowStake ? 'chip-on' : ''" :aria-pressed="filters.hideLowStake" @click="filters.hideLowStake = !filters.hideLowStake">
                Hide promobads
              </button>
            </div>
          </div>
          <div>
            <span class="label inline-flex items-center gap-1.5"><Columns3 :size="12" aria-hidden="true" /> Columns</span>
            <div class="mt-2 flex flex-wrap gap-1.5">
              <button
                v-for="c in columns"
                :key="c.key"
                type="button"
                class="chip"
                :class="visible[c.key] ? 'chip-on' : ''"
                :aria-pressed="visible[c.key]"
                @click="visible = { ...visible, [c.key]: !visible[c.key] }"
              >
                {{ c.label }}
              </button>
            </div>
          </div>
        </div>
        <div class="mt-3 flex justify-end">
          <button type="button" class="btn btn-sm btn-ghost" @click="reset">
            <RotateCcw :size="13" aria-hidden="true" />
            Reset
          </button>
          <button type="button" class="btn btn-sm btn-ghost ml-1.5 sm:hidden" @click="open = false">
            <X :size="13" aria-hidden="true" />
            Close
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

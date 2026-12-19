<script setup lang="ts">
import type { HeadToHead } from '~/components/tournament/Detail.vue'
import type { Column } from '~/components/tournament/Toolbar.vue'
import type { Database } from '~/types/database.types'
import type { SummaryRow } from '~/utils/matchSummary'
import type { Filters, SortKey, StoredTournament, TournamentRow } from '~/utils/tournamentView'
import { ArrowUpRight, CalendarCheck, Clock, Hourglass, RefreshCw, Sparkles, Target, Trophy } from '@lucide/vue'
import { deriveRow, outcomeOf } from '~/utils/matchSummary'
import { HOME_PAIR } from '~/utils/players'
import { filterTournaments, decorateTournament, defaultFilters, recommendations, sortRows } from '~/utils/tournamentView'

definePageMeta({ middleware: 'admin', layout: 'admin' })
useHead({ title: 'Tournaments · Admin' })

const client = useSupabaseClient<Database>()

// The heavy `entries` column stays on the server: estimates are precomputed
// into `summary` at refresh time.
const { data: stored, refresh } = await useAsyncData('tournaments', async () => {
  const { data, error } = await client
    .from('tournaments')
    .select('id, poona, name, start_date, end_date, listing, badnet, summary, badnet_error, badnet_fetched_at, opened_at, first_seen_at')
    .order('start_date')
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  return (data ?? []) as unknown as StoredTournament[]
})

const { data: roster } = await useAsyncData('tournaments-us', async () => {
  const { data } = await client.from('players').select('first_name, last_name, ffbad_license').not('ffbad_license', 'is', null)
  return data ?? []
})

/** Tim and Adrien with their licences, in HOME_PAIR order. */
const us = computed(() => HOME_PAIR.flatMap((h) => {
  const p = (roster.value ?? []).find(r => r.first_name.toLowerCase() === h.first_name.toLowerCase() && r.last_name.toLowerCase() === h.last_name.toLowerCase())
  return p?.ffbad_license ? [{ name: h.first_name, licence: p.ffbad_license }] : []
}))
const names = computed(() => Object.fromEntries(us.value.map(u => [u.licence, u.name])))

/**
 * Head-to-head from our own tagged matches: opponents (slots 3–4) by licence.
 * Loaded after the page shows; the table does not wait for it.
 */
const h2h = shallowRef(new Map<string, HeadToHead>())
onMounted(async () => {
  const { data } = await client
    .from('matches')
    .select(`played_on, format, best_of, points_to_win, win_by, points_cap,
      initial_server_side, side1_right_court_slot, side2_right_court_slot, title,
      match_players(slot, players(first_name, last_name, club, ffbad_license)),
      match_set_starts(set_number, server_slot, side1_right_court_slot, side2_right_court_slot),
      rallies(idx, winner_side, is_let, is_highlight, scored_by_player_id, ended_at_seconds)`)
    .is('source_match_id', null)
  const map = new Map<string, HeadToHead>()
  for (const m of data ?? []) {
    const outcome = outcomeOf(deriveRow(m as unknown as SummaryRow))
    if (!outcome || outcome.state === 'unfinished') continue
    for (const mp of m.match_players ?? []) {
      const licence = (mp.players as { ffbad_license: string | null } | null)?.ffbad_license
      if (mp.slot < 3 || !licence) continue
      const h = map.get(licence) ?? { won: 0, lost: 0, last: null }
      if (outcome.state === 'won') h.won += 1
      else h.lost += 1
      if (m.played_on && (!h.last || m.played_on > h.last)) h.last = m.played_on
      map.set(licence, h)
    }
  }
  h2h.value = map
})

const now = ref(new Date())
const rows = computed<TournamentRow[]>(() => (stored.value ?? []).map(t => decorateTournament(t, us.value, now.value)))

// ─── Toolbar state, remembered on this browser ─────────────────────────────

const COLUMNS: (Column & { width: string })[] = [
  { key: 'date', label: 'Date', width: '6.25rem' },
  { key: 'reg', label: 'Registration', width: '8.5rem' },
  { key: 'fill', label: 'Fill', width: '5.5rem' },
  { key: 'events', label: 'Events', width: '8rem' },
  { key: 'series', label: 'Series', width: '5.5rem' },
  { key: 'format', label: 'Format', width: '5rem' },
  { key: 'stake', label: 'Stake', width: '3rem' },
  { key: 'points', label: 'Points', width: '5.5rem' },
  { key: 'price', label: 'Price', width: '3.5rem' },
  { key: 'us', label: 'Us', width: '3.5rem' },
]
const STORE = 'tournaments-view-v1'
const filters = ref<Filters>(defaultFilters())
const sort = ref<{ key: SortKey, dir: 'asc' | 'desc' }>({ key: 'date', dir: 'asc' })
const visible = ref<Record<string, boolean>>(Object.fromEntries(COLUMNS.map(c => [c.key, !['series', 'stake'].includes(c.key)])))

onMounted(() => {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null')
    if (saved) {
      filters.value = { ...defaultFilters(), ...saved.filters }
      sort.value = saved.sort ?? sort.value
      visible.value = { ...visible.value, ...saved.visible }
    }
  }
  catch { /* a broken save is a fresh start */ }
  watch([filters, sort, visible], () => {
    localStorage.setItem(STORE, JSON.stringify({ filters: filters.value, sort: sort.value, visible: visible.value }))
  }, { deep: true })
})

const shown = computed(() => sortRows(filterTournaments(rows.value, filters.value), sort.value.key, sort.value.dir))
const template = computed(() => {
  const cols = COLUMNS.filter(c => visible.value[c.key])
  const before = cols.filter(c => c.key === 'date').map(c => c.width)
  const after = cols.filter(c => c.key !== 'date').map(c => c.width)
  return [...before, 'minmax(12rem,1fr)', ...after, '1.25rem'].join(' ')
})

const openId = ref<string | null>(null)

// ─── Dashboard ───────────────────────────────────────────────────────────────

const upcoming = computed(() => rows.value.filter(r => r.state !== 'past'))
const ours = computed(() => upcoming.value.filter(r => r.registered).sort((a, b) => a.start.localeCompare(b.start)))
const picks = computed(() => recommendations(rows.value, filters.value.maxKm))
const reachable = computed(() => upcoming.value.filter(r => r.eligible && (filters.value.maxKm == null || r.km == null || r.km <= filters.value.maxKm)))
const kpis = computed(() => [
  { label: 'Open now', value: reachable.value.filter(r => r.state === 'open').length, hint: `${reachable.value.filter(r => r.state === 'waitlist').length} on waiting list`, icon: CalendarCheck },
  { label: 'Closing this week', value: reachable.value.filter(r => (r.state === 'open' || r.state === 'waitlist') && (r.closesInDays ?? 99) <= 7 && !r.registered).length, hint: 'that you are not in', icon: Clock },
  { label: 'Opening soon', value: reachable.value.filter(r => r.state === 'soon').length, hint: `${reachable.value.filter(r => r.fresh).length} opened in 48 h`, icon: Hourglass },
  { label: 'We\'re in', value: ours.value.length, hint: ours.value.some(r => r.queued) ? `${ours.value.filter(r => r.queued).length} on a waiting list` : 'upcoming', icon: Trophy },
])

const ratings = computed(() => {
  const r = rows.value.find(x => x.summary?.ratings && Object.keys(x.summary.ratings).length)?.summary?.ratings ?? {}
  return us.value.filter(u => r[u.licence]).map(u => ({ ...u, ...r[u.licence]! }))
})

const lastFetch = computed(() => {
  const times = (stored.value ?? []).map(t => t.badnet_fetched_at).filter(Boolean) as string[]
  return times.length ? times.reduce((a, b) => (a > b ? a : b)) : null
})
function ago(iso: string | null) {
  if (!iso) return 'never'
  const min = Math.round((now.value.getTime() - new Date(iso).getTime()) / 6e4)
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`
}

const refreshing = ref(false)
const refreshNote = ref<string | null>(null)
async function runRefresh() {
  refreshing.value = true
  refreshNote.value = null
  try {
    const res = await $fetch<{ listed: number, badnet: number, failed: { name: string }[], ms: number }>('/api/tournaments/refresh', { method: 'POST' })
    refreshNote.value = `${res.listed} listed, ${res.badnet} Badnet pages read in ${Math.round(res.ms / 1000)} s${res.failed.length ? `, ${res.failed.length} failed` : ''}.`
    await refresh()
    now.value = new Date()
  }
  catch (cause) {
    const err = cause as { statusMessage?: string, message?: string }
    refreshNote.value = err.statusMessage ?? err.message ?? 'Refresh failed'
  }
  finally {
    refreshing.value = false
  }
}

const fmtDay = (iso: string) => new Date(`${iso}T12:00`).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`)

function focus(id: string) {
  openId.value = id
  filters.value = { ...filters.value, q: '' }
  nextTick(() => document.getElementById(`t-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
}
</script>

<template>
  <div>
    <AdminToolHeader :icon="Trophy" title="Tournaments" :subtitle="`${upcoming.length} upcoming in Nouvelle-Aquitaine · Badnet read ${ago(lastFetch)}`">
      <template #actions>
        <span v-for="r in ratings" :key="r.licence" class="hidden items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-xs md:inline-flex" :title="`${r.name}'s cotes: singles, doubles, mixed`">
          <span class="font-semibold text-ink">{{ r.name }}</span>
          <span class="tabular-nums text-ink-muted">S {{ r.S }} · D {{ r.D }} · M {{ r.M }}</span>
        </span>
        <button type="button" class="btn btn-sm btn-ghost" :disabled="refreshing" @click="runRefresh">
          <RefreshCw :size="14" :class="refreshing ? 'animate-spin' : ''" aria-hidden="true" />
          {{ refreshing ? 'Reading Badnet…' : 'Refresh' }}
        </button>
      </template>
    </AdminToolHeader>
    <p v-if="refreshNote" class="mt-3 text-sm text-ink-muted" role="status">
      {{ refreshNote }}
    </p>

    <!-- KPIs -->
    <section class="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="At a glance">
      <div
        v-for="(k, i) in kpis"
        :key="k.label"
        class="kpi relative overflow-hidden rounded-2xl glass p-4"
        :style="{ '--d': `${i * 70}ms` }"
      >
        <component :is="k.icon" :size="15" class="text-accent" aria-hidden="true" />
        <p class="mt-2 font-display text-4xl font-bold leading-none tabular-nums">
          <UiCountUp :value="k.value" />
        </p>
        <p class="mt-1 font-display text-xs font-semibold uppercase tracking-[0.12em] text-ink-muted">
          {{ k.label }}
        </p>
        <p class="text-xs text-ink-subtle">
          {{ k.hint }}
        </p>
      </div>
    </section>

    <!-- Ours + picks -->
    <section class="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      <div class="kpi rounded-2xl glass p-4 sm:p-5" style="--d: 280ms">
        <h2 class="eyebrow">
          <CalendarCheck :size="13" aria-hidden="true" /> Our next tournaments
        </h2>
        <p v-if="!ours.length" class="mt-3 text-sm text-ink-muted">
          Nothing booked. The picks on the right are a good place to start.
        </p>
        <ol class="mt-3 space-y-1">
          <li v-for="r in ours.slice(0, 6)" :key="r.id">
            <button type="button" class="grid w-full grid-cols-[4.75rem_minmax(0,1fr)] items-baseline gap-x-3 rounded-lg px-2 py-1.5 text-left transition-colors duration-150 hover:bg-panel-strong" @click="focus(r.id)">
              <span class="text-xs font-semibold tabular-nums text-ink-muted">{{ fmtDay(r.start) }}</span>
              <span class="truncate text-sm font-medium" :title="r.name">{{ r.name }}</span>
              <span class="col-start-2 mt-1 flex flex-wrap gap-1">
                <template v-for="o in r.ours" :key="o.licence">
                  <span
                    v-for="reg in o.regs"
                    :key="o.licence + reg.discipline"
                    class="rounded-md px-1.5 py-0.5 font-mono text-[0.6875rem] font-semibold"
                    :class="reg.waiting !== null ? 'border border-dashed border-accent text-accent' : 'bg-accent-soft text-accent'"
                    :title="`${o.name}${reg.partner ? ` with ${reg.partner}` : ''}`"
                  >{{ o.name }} · {{ reg.status.replace(/\s*oui\s*/i, ' ').trim() }}{{ reg.waiting ? ` #${reg.waiting}` : '' }}</span>
                </template>
              </span>
            </button>
          </li>
        </ol>
      </div>

      <div class="kpi self-start rounded-2xl glass p-4 sm:p-5" style="--d: 340ms">
        <h2 class="eyebrow">
          <Target :size="13" aria-hidden="true" /> Worth a look
        </h2>
        <p v-if="!picks.length" class="mt-3 text-sm text-ink-muted">
          No open tournament with a field to measure yet. Try a wider distance.
        </p>
        <!-- Phone: a swipeable row; wider: three columns. -->
        <div class="-mx-4 mt-3 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0 sm:pb-0">
          <button
            v-for="(r, i) in picks"
            :key="r.id"
            type="button"
            class="pick group relative flex w-[78%] shrink-0 snap-start flex-col rounded-xl border p-3 text-left sm:w-auto transition-[transform,border-color,box-shadow] duration-300 ease-brand hover:-translate-y-0.5 hover:border-accent/60 hover:shadow-[0_14px_30px_-18px_var(--ui-accent)]"
            :class="i === 0 ? 'border-accent/40 bg-accent-soft' : 'border-line bg-panel'"
            @click="focus(r.id)"
          >
            <span class="flex items-start justify-between gap-2">
              <span class="font-display text-3xl font-bold leading-none tabular-nums text-accent">{{ signed(r.pick!.expected) }}</span>
              <ArrowUpRight :size="15" class="text-ink-subtle transition-transform duration-300 ease-brand group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-accent" aria-hidden="true" />
            </span>
            <span class="mt-0.5 text-[0.6875rem] text-ink-subtle"><span class="font-mono">{{ r.pick!.event }}</span> expected · max {{ signed(r.pick!.best) }}</span>
            <span class="mt-2 line-clamp-2 text-sm font-semibold leading-snug">
              <Sparkles v-if="r.fresh" :size="12" class="mr-0.5 inline text-accent" aria-hidden="true" />{{ r.name }}
            </span>
            <span class="mt-auto pt-1.5 text-xs text-ink-muted">
              {{ fmtDay(r.start) }}<span v-if="r.km != null"> · {{ r.km }} km</span><span v-if="r.price != null"> · {{ r.price }} €</span>
            </span>
            <span v-if="r.closesInDays != null" class="text-xs" :class="r.closesInDays <= 7 ? 'font-semibold text-accent' : 'text-ink-subtle'">
              closes in {{ r.closesInDays }} d{{ r.state === 'waitlist' ? ' · waiting list' : '' }}
            </span>
            <span v-else-if="r.opensInDays != null" class="text-xs text-ink-subtle">opens in {{ r.opensInDays }} d</span>
          </button>
        </div>
      </div>
    </section>

    <!-- Table -->
    <section class="mt-6">
      <TournamentToolbar
        v-model:filters="filters"
        v-model:sort="sort"
        v-model:visible="visible"
        :columns="COLUMNS"
        :shown="shown.length"
        :total="rows.length"
        class="relative z-30 lg:sticky lg:top-[4.5rem]"
      />

      <div class="mt-3 overflow-hidden rounded-2xl border border-line bg-panel">
        <div
          class="hidden items-center gap-3 border-b border-line px-4 py-2.5 font-display text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-ink-subtle lg:grid"
          :style="{ gridTemplateColumns: template }"
          aria-hidden="true"
        >
          <span v-if="visible.date">Date</span>
          <span>Tournament</span>
          <span v-if="visible.reg">Registration</span>
          <span v-if="visible.fill">Players</span>
          <span v-if="visible.events">Events</span>
          <span v-if="visible.series">Series</span>
          <span v-if="visible.format">Format</span>
          <span v-if="visible.stake">Stake</span>
          <span v-if="visible.points" class="text-right">Points</span>
          <span v-if="visible.price" class="text-right">Price</span>
          <span v-if="visible.us" class="text-right">Us</span>
          <span />
        </div>

        <TransitionGroup tag="div" name="t-list" class="relative">
          <TournamentRow
            v-for="(r, i) in shown"
            :id="`t-${r.id}`"
            :key="r.id"
            :row="r"
            :open="openId === r.id"
            :visible="visible"
            :template="template"
            :h2h="h2h"
            :names="names"
            class="scroll-mt-40"
            :style="{ '--i': Math.min(i, 14) }"
            @toggle="openId = openId === r.id ? null : r.id"
          />
        </TransitionGroup>

        <p v-if="!shown.length" class="px-4 py-12 text-center text-sm text-ink-muted">
          {{ rows.length ? 'No tournament matches these filters.' : 'No tournaments yet: hit Refresh to read MyFFBaD and Badnet.' }}
        </p>
      </div>
      <p class="mt-3 text-xs text-ink-subtle">
        Points: the FFBaD per-match grid (since Sept 2025), times the stake coefficient, against the registered field nearest your cote.
        Expected is per player with today's entries; it moves as people register.
      </p>
    </section>
  </div>
</template>

<style scoped>
.kpi {
  animation: rise 560ms var(--ease-brand) both;
  animation-delay: var(--d, 0ms);
}

/* First paint: rows rise in a short cascade (capped, so a long list is not slow). */
:deep(.t-row) {
  animation: rise 460ms var(--ease-brand) both;
  animation-delay: calc(var(--i, 0) * 28ms + 120ms);
}

/* Sort and filter: rows glide to their new place (FLIP), leave by fading. */
.t-list-move {
  transition: transform 520ms var(--ease-brand);
}
.t-list-enter-active {
  transition: opacity 320ms var(--ease-brand), transform 320ms var(--ease-brand);
}
.t-list-leave-active {
  transition: opacity 180ms ease-in;
  position: absolute;
  inset-inline: 0;
}
.t-list-enter-from {
  opacity: 0;
  transform: translate3d(0, 10px, 0);
}
.t-list-leave-to {
  opacity: 0;
}
</style>

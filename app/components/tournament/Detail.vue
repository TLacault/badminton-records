<script setup lang="ts">
import type { Event } from '~~/shared/tournaments'
import type { TournamentRow } from '~/utils/tournamentView'
import { CalendarClock, ExternalLink, MapPin, Swords, TriangleAlert, Trophy } from '@lucide/vue'
import { myffbadProfileUrl } from '~/utils/players'

/**
 * A tournament opened up: what each event is worth to us and against whom,
 * then the practical side (dates, series fill, prices, the organiser's notes)
 * and the way in.
 */
export interface HeadToHead { won: number, lost: number, last: string | null }

const props = defineProps<{
  row: TournamentRow
  h2h: Map<string, HeadToHead>
  names: Record<string, string>
}>()

const FORMAT_LABEL = { 'single-pool': 'Single pool', 'pools-ko': 'Pools, then knock-out', 'ko': 'Knock-out', 'unknown': 'Format not announced' } as const

const ORDER: Event[] = ['DH', 'SH', 'MX', 'SD', 'DD']
const estimates = computed(() => [...(Array.isArray(props.row.summary?.estimates) ? props.row.summary.estimates : [])]
  .sort((a, b) => ORDER.indexOf(a.event) - ORDER.indexOf(b.event) || b.expected - a.expected))

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`)

function record(licences: string[]): HeadToHead | null {
  let won = 0
  let lost = 0
  let last: string | null = null
  for (const l of licences) {
    const h = props.h2h.get(l)
    if (!h) continue
    won += h.won
    lost += h.lost
    if (h.last && (!last || h.last > last)) last = h.last
  }
  return won + lost ? { won, lost, last } : null
}

const fmtDate = (iso: string | null) => iso
  ? new Date(iso.length > 10 ? iso : `${iso}T12:00`).toLocaleString('fr-FR', {
      weekday: 'short', day: 'numeric', month: 'short', ...(iso.length > 10 ? { hour: '2-digit', minute: '2-digit' } : {}),
    })
  : '—'

const timeline = computed(() => {
  const h = props.row.raw.badnet
  return [
    { label: 'Club members open', at: h?.opensClubAt ?? null },
    { label: 'Registrations open', at: props.row.opensAt },
    { label: 'Registrations close', at: props.row.closesAt },
    { label: 'Ranking date (CPPH)', at: h?.cpphDate ?? null },
    { label: 'Draw', at: h?.drawDate ?? null },
    { label: 'Tournament', at: props.row.start },
  ].filter(s => s.at)
    .map(s => ({ ...s, done: s.at! <= new Date().toISOString().slice(0, s.at!.length) }))
})

const draws = computed(() => props.row.draws.filter(d => d.entries > 0 || d.capacity))
const notesOpen = ref(false)
</script>

<template>
  <div class="grid gap-5 p-4 sm:p-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
    <!-- What it is worth -->
    <section class="min-w-0">
      <h3 class="eyebrow">
        <Trophy :size="13" aria-hidden="true" /> What it's worth
      </h3>
      <p v-if="!estimates.length" class="mt-3 text-sm text-ink-muted">
        {{ row.error ? 'Badnet could not be read for this one.' : row.eligible ? 'Nobody registered yet in our events, so there is no field to measure.' : 'Not open to seniors.' }}
      </p>
      <div class="mt-3 grid gap-3">
        <article v-for="(e, i) in estimates" :key="e.event + e.who.join()" class="detail-card rounded-xl border border-line bg-panel p-3.5" :style="{ '--d': `${i * 60}ms` }">
          <header class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <p class="font-display text-sm font-bold uppercase tracking-[0.1em]">
              <span class="font-mono text-accent">{{ e.event }}</span>
              · {{ e.who.map(l => names[l] ?? l).join(' & ') }}
              <span class="font-sans text-xs font-medium normal-case tracking-normal text-ink-subtle">cote {{ e.rating }}</span>
            </p>
            <p class="text-xs text-ink-subtle">
              {{ FORMAT_LABEL[e.format] }}<span v-if="!e.formatSure && e.format !== 'unknown'"> (guessed)</span>
              · {{ e.matches === e.maxMatches ? `${e.matches} matches` : `${e.matches} sure, up to ${e.maxMatches}` }}
              <span v-if="e.coefficient !== 1"> · ×{{ e.coefficient }}</span>
            </p>
          </header>
          <div class="mt-2 flex items-end gap-4">
            <p class="font-display text-4xl font-bold leading-none tabular-nums" :class="e.expected > 0 ? 'text-accent' : 'text-ink-muted'">
              {{ signed(e.expected) }}
            </p>
            <p class="pb-0.5 text-sm text-ink-muted">
              expected each · <span class="font-semibold text-ink">{{ signed(e.best) }}</span> winning it all
            </p>
          </div>
          <p class="mt-1 text-xs text-ink-subtle">
            {{ e.seriesKnown ? 'Your actual series' : 'Likely bracket' }}: cotes {{ e.bracket?.[0] }}–{{ e.bracket?.[1] }}
          </p>
          <ul class="mt-3 grid gap-1">
            <li
              v-for="o in e.opponents"
              :key="o.licences.join()"
              class="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 rounded-lg px-2 py-1.5 text-sm transition-colors duration-150 hover:bg-panel-strong"
            >
              <span class="min-w-0 truncate">
                <template v-for="(n, k) in o.names" :key="n">
                  <span v-if="k" class="text-ink-subtle"> & </span>
                  <a
                    v-if="o.licences[k]"
                    :href="myffbadProfileUrl(o.licences[k]) ?? undefined"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="hover:text-accent hover:underline"
                  >{{ n }}</a>
                  <span v-else>{{ n }}</span>
                </template>
              </span>
              <span
                v-if="record(o.licences)"
                class="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[0.6875rem] font-semibold tabular-nums"
                :class="record(o.licences)!.won >= record(o.licences)!.lost ? 'border-accent/50 text-accent' : 'border-line-strong text-ink-muted'"
                :title="`Our tagged matches against them${record(o.licences)!.last ? `, last ${record(o.licences)!.last}` : ''}`"
              >
                <Swords :size="11" aria-hidden="true" />
                {{ record(o.licences)!.won }}–{{ record(o.licences)!.lost }}
              </span>
              <span v-else />
              <span class="w-24 text-right">
                <span class="tabular-nums" :class="o.rating > e.rating ? 'font-semibold text-ink' : 'text-ink-muted'">{{ Math.round(o.rating) }}</span>
                <span class="ml-1.5 inline-block w-10 text-left text-[0.6875rem] tabular-nums text-ink-subtle">{{ signed(Math.round(o.rating - e.rating)) }}</span>
              </span>
            </li>
          </ul>
        </article>
      </div>
    </section>

    <!-- The practical side -->
    <section class="min-w-0 space-y-5">
      <div class="flex flex-wrap gap-2">
        <a :href="row.badnetUrl" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm">
          {{ row.state === 'open' || row.state === 'waitlist' ? 'Register on Badnet' : 'Open on Badnet' }}
          <ExternalLink :size="13" aria-hidden="true" />
        </a>
        <a :href="row.myffbadUrl" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">
          MyFFBaD <ExternalLink :size="13" aria-hidden="true" />
        </a>
        <a v-if="row.mapsUrl" :href="row.mapsUrl" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">
          <MapPin :size="13" aria-hidden="true" /> Map
        </a>
      </div>

      <p v-if="row.error" class="flex items-start gap-2 rounded-xl border border-accent/40 bg-accent-soft px-3 py-2.5 text-sm text-accent">
        <TriangleAlert :size="15" class="mt-0.5 shrink-0" aria-hidden="true" /> {{ row.error }}
      </p>

      <div>
        <h3 class="label inline-flex items-center gap-1.5">
          <CalendarClock :size="12" aria-hidden="true" /> Key dates
        </h3>
        <ol class="mt-2.5 border-l border-line pl-4">
          <li v-for="s in timeline" :key="s.label" class="relative pb-2.5 text-sm last:pb-0">
            <span
              class="absolute -left-[1.3rem] top-1.5 size-2 rounded-full border"
              :class="s.done ? 'border-ink-subtle bg-ink-subtle' : 'border-accent bg-bg shadow-[0_0_10px_-2px_var(--ui-accent)]'"
              aria-hidden="true"
            />
            <span :class="s.done ? 'text-ink-subtle' : 'text-ink'">{{ s.label }}</span>
            <span class="float-right tabular-nums" :class="s.done ? 'text-ink-subtle' : 'font-semibold'">{{ fmtDate(s.at) }}</span>
          </li>
        </ol>
      </div>

      <div v-if="draws.length">
        <h3 class="label">
          Draws <span class="normal-case tracking-normal text-ink-subtle">· entries / places</span>
        </h3>
        <ul class="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
          <li v-for="d in draws" :key="d.name" class="min-w-0 text-xs">
            <div class="flex justify-between gap-2">
              <span class="truncate font-mono font-semibold">{{ d.name }}</span>
              <span class="tabular-nums text-ink-muted">{{ d.entries }}{{ d.capacity ? `/${d.capacity}` : '' }}</span>
            </div>
            <div class="mt-1 h-1 overflow-hidden rounded-full bg-line">
              <div
                class="fill-bar h-full rounded-full"
                :class="d.capacity && d.entries >= d.capacity ? 'bg-brand' : 'bg-ink-subtle'"
                :style="{ '--w': `${d.capacity ? Math.min(100, (d.entries / d.capacity) * 100) : 100}%` }"
              />
            </div>
          </li>
        </ul>
      </div>

      <div class="grid grid-cols-2 gap-3 text-sm">
        <div v-if="row.raw.badnet?.prices.length">
          <h3 class="label">
            Prices
          </h3>
          <ul class="mt-1.5 space-y-0.5">
            <li v-for="p in row.raw.badnet.prices" :key="p.label" class="flex justify-between gap-2 text-ink-muted">
              <span class="truncate">{{ p.label.replace('Inscription ', '') }}</span>
              <span class="tabular-nums text-ink">{{ p.amount.toFixed(2).replace('.00', '') }} €</span>
            </li>
          </ul>
        </div>
        <div>
          <h3 class="label">
            Field
          </h3>
          <p class="mt-1.5 text-ink-muted">
            {{ row.sublevels.join(' · ') || '—' }}
          </p>
          <p v-if="row.maxDraws" class="text-ink-muted">
            {{ row.maxDraws }} event{{ row.maxDraws > 1 ? 's' : '' }} max
          </p>
          <p class="text-ink-subtle">
            {{ row.raw.listing.organizer }}
          </p>
        </div>
      </div>

      <div v-if="row.notes">
        <h3 class="label">
          Organiser's notes
        </h3>
        <p class="mt-1.5 whitespace-pre-line text-sm text-ink-muted" :class="notesOpen ? '' : 'line-clamp-4'">
          {{ row.notes }}
        </p>
        <button v-if="row.notes.length > 260" type="button" class="mt-1 text-xs font-semibold text-accent hover:underline" @click="notesOpen = !notesOpen">
          {{ notesOpen ? 'Less' : 'Read all' }}
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.detail-card {
  animation: rise 480ms var(--ease-brand) both;
  animation-delay: var(--d, 0ms);
}
.fill-bar {
  width: var(--w);
  animation: grow 700ms var(--ease-brand) both;
}
@keyframes grow {
  from { width: 0; }
}
</style>

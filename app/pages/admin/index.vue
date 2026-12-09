<script setup lang="ts">
import type { Database } from '~/types/database.types'
import type { ListRow } from '~/utils/videoFilters'
import { CircleCheck, Clapperboard, MapPin, RefreshCw, Timer, TriangleAlert, Video, Workflow } from '@lucide/vue'
import { LIST_SELECT, withSource } from '~/utils/matchSummary'
import { groupBySession } from '~/utils/sessions'
import { applyFilters, decorate, emptyFilters } from '~/utils/videoFilters'

definePageMeta({ middleware: 'admin', layout: 'admin' })

const client = useSupabaseClient<Database>()

type AdminMatch = ListRow & {
  visibility: string
  youtube_video_id: string | null
  youtube_title: string | null
  video_kind: string
}

const { data: matches, refresh } = await useAsyncData('admin-matches', async () => {
  const { data } = await client
    .from('matches')
    .select(`${LIST_SELECT}, visibility, youtube_video_id`)
    .order('played_on', { ascending: false, nullsFirst: false })
  return withSource((data ?? []) as unknown as (AdminMatch & { source?: unknown })[])
}, {
  // Rows are toggled in place — publish, tagging status — and a shallow ref
  // (the Nuxt default) would not notice a property changing on one of them.
  deep: true,
})

const filters = ref(emptyFilters())
const entries = computed(() => decorate(matches.value ?? []))
const filtered = computed(() => applyFilters(entries.value, filters.value))

/**
 * The same evenings the public library shows. An admin scanning for "the
 * Tuesday I have not tagged yet" is looking for a session, not a row, and the
 * query already comes back ordered by date so this is one pass.
 */
/**
 * One card per match: the raw and the videos cut from it (linked by
 * source_match_id). A video whose raw is not in the library stands alone.
 * A card shows when any of its videos answers the filters.
 */
type Entry = (typeof entries.value)[number]
interface Card { lead: Entry, raw: AdminMatch | null, videos: Partial<Record<'match' | 'highlights' | 'shorts', AdminMatch>> }
const cards = computed<Card[]>(() => {
  const shown = new Set(filtered.value.map(e => e.row.id))
  const byRaw = new Map<string, Card>()
  const out: Card[] = []
  for (const e of entries.value) if (e.row.video_kind === 'raw') {
    const card = { lead: e, raw: e.row, videos: {} }
    byRaw.set(e.row.id, card)
    out.push(card)
  }
  for (const e of entries.value) {
    if (e.row.video_kind === 'raw') continue
    const kind = e.row.video_kind as 'match' | 'highlights' | 'shorts'
    const home = e.row.source_match_id ? byRaw.get(e.row.source_match_id) : null
    if (home && !home.videos[kind]) home.videos[kind] = e.row
    else out.push({ lead: e, raw: null, videos: { [kind]: e.row } })
  }
  return out.filter(c => [c.raw, ...Object.values(c.videos)].some(r => r && shown.has(r.id)))
})
const sessions = computed(() => groupBySession(cards.value, card => card.lead.row))

/** Header summary. Cheap to derive and the only place the two flags are ever
 *  visible as totals rather than per row. */
const counts = computed(() => {
  const rows = matches.value ?? []
  return {
    total: rows.length,
    tagged: rows.filter(m => m.tagging_status === 'tagged').length,
    published: rows.filter(m => m.visibility === 'public').length,
  }
})

const importing = ref(false)
const importResult = ref<string | null>(null)
const importError = ref<string | null>(null)

async function importFromYouTube() {
  importing.value = true
  importResult.value = null
  importError.value = null
  try {
    const res = await $fetch('/api/youtube/import', { method: 'POST' })
    const refreshed = res.refreshed
      ? ` ${res.refreshed} thumbnail${res.refreshed === 1 ? '' : 's'} or duration${res.refreshed === 1 ? '' : 's'} updated.`
      : ''
    importResult.value = (res.imported
      ? `Imported ${res.imported} new video${res.imported === 1 ? '' : 's'} (${res.skipped} already known).`
      : `No new videos — all ${res.found} are already imported.`) + refreshed
    await refresh()
  }
  catch (cause) {
    const err = cause as { statusMessage?: string, message?: string }
    importError.value = err.statusMessage ?? err.message ?? 'Import failed'
  }
  finally {
    importing.value = false
  }
}

/** Optimistic: flip locally, roll back if the write is rejected. */
async function toggleVisibility(id: string, current: string) {
  const next = current === 'public' ? 'private' : 'public'
  const row = matches.value?.find(m => m.id === id)
  if (row) row.visibility = next
  const { error } = await client.from('matches').update({ visibility: next }).eq('id', id)
  if (error) {
    if (row) row.visibility = current
    importError.value = error.message
  }
}

/**
 * Tagging status straight from the list. It is normally written by the tagger
 * as work progresses; this is the same correction the edit form offers, one
 * screen earlier.
 */
async function setTaggingStatus(id: string, next: string) {
  const row = matches.value?.find(m => m.id === id)
  const previous = row?.tagging_status
  if (row) row.tagging_status = next
  const { error } = await client.from('matches').update({ tagging_status: next }).eq('id', id)
  if (error) {
    if (row && previous) row.tagging_status = previous
    importError.value = error.message
  }
}
</script>

<template>
  <div>
    <AdminToolHeader :icon="Video" title="Videos" :subtitle="`${counts.total} imported · ${counts.tagged} edited · ${counts.published} published · new uploads come in every 10 min`">
      <template #actions>
        <button data-testid="yt-import" :disabled="importing" class="btn btn-sm btn-ghost" title="Look now instead of waiting for the next check" @click="importFromYouTube">
          <RefreshCw :size="14" :class="importing ? 'animate-spin' : ''" aria-hidden="true" />
          {{ importing ? 'Importing…' : 'Import now' }}
        </button>
      </template>
    </AdminToolHeader>

    <p
      v-if="importResult"
      data-testid="yt-import-result"
      role="status"
      class="mt-5 flex items-start gap-2 rounded-xl border border-line bg-panel px-4 py-3 text-sm text-ink-muted"
    >
      <CircleCheck :size="16" class="mt-px shrink-0 text-accent" aria-hidden="true" />
      {{ importResult }}
    </p>
    <p
      v-if="importError"
      data-testid="yt-import-error"
      role="alert"
      class="mt-5 flex items-start gap-2 rounded-xl border border-accent/40 bg-accent-soft px-4 py-3 text-sm text-accent"
    >
      <TriangleAlert :size="16" class="mt-px shrink-0" aria-hidden="true" />
      {{ importError }}
    </p>

    <VideoFilterBar
      v-model="filters"
      class="mt-8"
      :entries="entries"
      :result-count="filtered.length"
      show-status
    />

    <div class="mt-4 flex flex-col gap-8">
      <section
        v-for="(session, s) in sessions"
        :key="session.date ?? `undated-${s}`"
        data-testid="admin-session"
      >
        <!-- Sticky, like the public library: on a long evening the date stays
             overhead while you scan. Offset by the admin header's height. -->
        <header class="sticky top-14 z-10 -mx-2 mb-3 border-b border-line bg-bg/85 px-2 py-2 backdrop-blur-xl">
          <div class="flex items-center justify-between gap-3">
            <h2 class="font-display text-lg font-bold uppercase tracking-wide text-ink">
              <template v-if="session.eventName">{{ session.eventName }} · </template>{{ formatDateLong(session.date) }}
            </h2>
            <NuxtLink v-if="session.date" :to="`/admin/sessions/${session.date}`" class="btn btn-sm btn-ghost" title="Every match of this day in one pipeline">
              <Workflow :size="13" aria-hidden="true" /> Session pipeline
            </NuxtLink>
          </div>
          <ul class="mt-0.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted">
            <li class="inline-flex items-center gap-1.5">
              <Clapperboard :size="12" class="text-accent" aria-hidden="true" />
              {{ session.matchCount }} {{ session.matchCount === 1 ? 'match' : 'matches' }}
            </li>
            <li v-if="session.totalSeconds" class="inline-flex items-center gap-1.5">
              <Timer :size="12" class="text-accent" aria-hidden="true" />
              <span class="tabular-nums">{{ formatSpan(session.totalSeconds) }}</span>
            </li>
            <li v-if="session.venue" class="inline-flex items-center gap-1.5">
              <MapPin :size="12" class="text-accent" aria-hidden="true" />
              {{ session.venue }}
            </li>
          </ul>
        </header>

        <ul class="flex flex-col gap-3">
          <AdminMatchCard
            v-for="(card, c) in session.matches"
            :key="card.lead.row.id"
            :raw="card.raw"
            :videos="card.videos"
            :title="card.lead.title"
            :outcome="card.lead.outcome"
            :index="c"
            @visibility="toggleVisibility"
            @status="setTaggingStatus"
          />
        </ul>
      </section>
    </div>

    <p
      v-if="matches?.length && !filtered.length"
      class="mt-4 rounded-2xl border border-dashed border-line px-6 py-12 text-center text-sm text-ink-muted"
    >
      No match answers to that.
    </p>

    <div
      v-if="!matches?.length"
      data-testid="no-matches"
      class="mt-8 rounded-2xl border border-dashed border-line px-6 py-16 text-center"
    >
      <Video :size="30" class="mx-auto text-ink-subtle" aria-hidden="true" />
      <p class="mt-4 font-display text-xl font-semibold uppercase tracking-wide text-ink">
        No videos yet
      </p>
      <p class="mx-auto mt-2 max-w-sm text-sm text-ink-muted">
        Pull the channel's uploads in — it only ever adds video ids you do not already hold.
      </p>
      <button :disabled="importing" class="btn btn-primary mt-6" @click="importFromYouTube">
        <RefreshCw :size="15" :class="importing ? 'animate-spin' : ''" aria-hidden="true" />
        Import from YouTube
      </button>
    </div>
  </div>
</template>

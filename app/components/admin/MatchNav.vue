<script setup lang="ts">
import { ArrowLeft, CalendarDays, Clapperboard, Eye, Film, SlidersHorizontal, Smartphone, Sparkles, Tag, Wand2, Workflow } from '@lucide/vue'

/**
 * The bar over a match's admin pages, kept in the layout so it never reloads.
 *
 * Left, managing it: Setup (of the video in view), the match's pipeline and
 * the pipeline of its whole session (every raw of that day).
 * Middle, Watch: the four videos of the match (the raw recording and the three
 * linked to it), each opening its page as the site shows it; one not made yet
 * is greyed out.
 * Right, Create: the four tools, which all work on the raw.
 */
type Tool = 'view' | 'pipeline' | 'tag' | 'publish' | 'highlights' | 'shorts' | 'setup'
const props = defineProps<{ matchId: string, current: Tool }>()

const client = useSupabaseClient()
// One key for the bar: Setup refreshes it after a save, so a new link shows at once.
const { data: family } = await useAsyncData('admin-match-nav', async () => {
  const { data: self } = await client.from('matches').select('id, source_match_id').eq('id', props.matchId).maybeSingle()
  const rawId = (self as { source_match_id: string | null } | null)?.source_match_id ?? props.matchId
  const { data } = await client.from('matches').select('id, video_kind, played_on').or(`id.eq.${rawId},source_match_id.eq.${rawId}`)
  const videos = (data ?? []) as { id: string, video_kind: string, played_on: string | null }[]
  return { rawId, videos, playedOn: videos.find(v => v.id === rawId)?.played_on ?? null }
}, { watch: [() => props.matchId] })

const rawId = computed(() => family.value?.rawId ?? props.matchId)

const MADE = [
  { kind: 'raw', label: 'Raw', icon: Film },
  { kind: 'match', label: 'YouTube', icon: Clapperboard },
  { kind: 'highlights', label: 'Highlights', icon: Sparkles },
  { kind: 'shorts', label: 'Shorts', icon: Smartphone },
] as const

const made = computed(() => MADE.map(m => ({ ...m, id: family.value?.videos.find(v => v.video_kind === m.kind)?.id ?? null })))

const CREATE = [
  { id: 'tag', label: 'Tag', icon: Tag, path: '/tag' },
  { id: 'publish', label: 'YouTube', icon: Clapperboard, path: '/publish' },
  { id: 'highlights', label: 'Highlights', icon: Sparkles, path: '/highlights' },
  { id: 'shorts', label: 'Shorts', icon: Smartphone, path: '/shorts' },
] as const

const TAB = 'flex min-h-8 items-center gap-1.5 rounded-lg px-3 font-display text-[0.6875rem] font-semibold uppercase tracking-[0.08em] transition-[color,background-color,box-shadow] duration-200 ease-brand'
const on = 'bg-brand text-on-brand shadow-[0_4px_14px_-6px_var(--ui-accent)]'
const off = 'text-ink-muted hover:bg-ink/5 hover:text-ink'
</script>

<template>
  <nav
    aria-label="Match"
    class="z-30 -mx-2 mb-4 flex flex-wrap items-center gap-3 border-b border-line bg-bg/85 px-2 py-2 backdrop-blur-xl lg:sticky lg:top-16"
  >
    <NuxtLink
      to="/admin"
      class="flex min-h-9 items-center gap-2 rounded-lg font-display text-xs font-semibold uppercase tracking-[0.16em] text-ink-subtle transition-colors duration-200 hover:text-accent"
    >
      <ArrowLeft :size="14" aria-hidden="true" />
      Videos
    </NuxtLink>

    <div class="flex gap-1 rounded-xl border border-line bg-bg-deep p-1" role="group" aria-label="Manage this match">
      <NuxtLink
        :to="`/admin/matches/${matchId}/setup`"
        :aria-current="current === 'setup' ? 'page' : undefined"
        :class="[TAB, current === 'setup' ? on : off]"
        title="Setup of this video"
      >
        <SlidersHorizontal :size="14" aria-hidden="true" />
        Setup
      </NuxtLink>
      <NuxtLink
        :to="`/admin/matches/${rawId}/pipeline`"
        :aria-current="current === 'pipeline' ? 'page' : undefined"
        :class="[TAB, current === 'pipeline' ? on : off]"
      >
        <Workflow :size="14" aria-hidden="true" />
        Pipeline
      </NuxtLink>
      <NuxtLink
        v-if="family?.playedOn"
        :to="`/admin/sessions/${family.playedOn}`"
        :class="[TAB, off]"
        title="Every match of this day in one pipeline"
      >
        <CalendarDays :size="14" aria-hidden="true" />
        Session pipeline
      </NuxtLink>
    </div>

    <div class="mx-auto flex items-center gap-3">
      <span class="flex items-center gap-1.5 font-display text-xs font-semibold uppercase tracking-[0.16em] text-ink-subtle">
        <Eye :size="14" aria-hidden="true" />
        Watch
      </span>
      <div class="flex gap-1 rounded-xl border border-line bg-bg-deep p-1" role="group" aria-label="Videos of this match">
        <template v-for="v in made" :key="v.kind">
          <NuxtLink
            v-if="v.id"
            :to="`/admin/matches/${v.id}`"
            :aria-current="current === 'view' && v.id === matchId ? 'page' : undefined"
            :class="[TAB, current === 'view' && v.id === matchId ? on : off]"
          >
            <component :is="v.icon" :size="14" aria-hidden="true" />
            {{ v.label }}
          </NuxtLink>
          <span v-else :class="TAB" class="cursor-not-allowed text-ink-subtle/40" :title="`No ${v.label} video linked yet`">
            <component :is="v.icon" :size="14" aria-hidden="true" />
            {{ v.label }}
          </span>
        </template>
      </div>
    </div>

    <div class="flex items-center gap-3">
      <span class="flex items-center gap-1.5 font-display text-xs font-semibold uppercase tracking-[0.16em] text-ink-subtle">
        <Wand2 :size="14" aria-hidden="true" />
        Create
      </span>
      <div class="flex gap-1 rounded-xl border border-line bg-bg-deep p-1" role="group" aria-label="Create from the raw recording">
        <NuxtLink
          v-for="tool in CREATE"
          :key="tool.id"
          :to="`/admin/matches/${rawId}${tool.path}`"
          :aria-current="tool.id === current ? 'page' : undefined"
          :class="[TAB, tool.id === current ? on : off]"
        >
          <component :is="tool.icon" :size="14" aria-hidden="true" />
          {{ tool.label }}
        </NuxtLink>
      </div>
    </div>
  </nav>
</template>

<script setup lang="ts">
import type { Component } from 'vue'
import type { Database } from '~/types/database.types'
import { Check, CircleDashed, Clapperboard, Eye, EyeOff, Film, Settings2, SlidersHorizontal, Smartphone, Sparkles, Tag, Workflow } from '@lucide/vue'
import { isHomePlayer } from '~/utils/players'
import { TAGGING_STATES } from '~/utils/taggingStatus'

/**
 * One match of the library: the raw recording and the three videos cut from
 * it, as one card. The picture is the full match on YouTube once it is up,
 * else the thumbnail it will go up with (drawn from the setup), else the raw.
 * The four tiles say where each video stands: a made video opens its admin page,
 * the rest open their tool (made ones keep theirs in Manage).
 * The next thing to do is the one tile in crimson.
 */
export interface CardRow {
  id: string
  video_kind: string
  visibility: string
  tagging_status: string
  youtube_title: string | null
  youtube_thumbnail_url: string | null
  youtube_duration_seconds: number | null
  match_players?: { slot: number, players: { first_name: string, last_name: string, club?: string | null } | null }[] | null
}
type Kind = 'match' | 'highlights' | 'shorts'

const props = defineProps<{
  raw: CardRow | null
  videos: Partial<Record<Kind, CardRow>>
  title: string
  outcome: { state: string, scoreLabel: string } | null
  index: number
}>()
const emit = defineEmits<{ visibility: [id: string, current: string], status: [id: string, value: string] }>()

const client = useSupabaseClient<Database>()
// Resolved in script: Nuxt only rewrites it here; called from the template it stays a dead <nuxtlink> tag.
const NuxtLink = resolveComponent('NuxtLink')
const lead = computed(() => props.raw ?? props.videos.match ?? props.videos.highlights ?? props.videos.shorts!)
const rawId = computed(() => props.raw?.id ?? null)

// ── The picture ─────────────────────────────────────────────────────────────
const drawnThumb = ref<string | null>(null)
const el = ref<HTMLElement | null>(null)
onMounted(() => {
  if (props.videos.match?.youtube_thumbnail_url || !rawId.value) return
  // Drawn when the card comes into view: a long library does not paint fifty canvases on load.
  const io = new IntersectionObserver(([e]) => {
    if (!e?.isIntersecting) return
    io.disconnect()
    generatedThumb(client, rawId.value!).then(url => (drawnThumb.value = url))
  }, { rootMargin: '300px' })
  if (el.value) io.observe(el.value)
  onBeforeUnmount(() => io.disconnect())
})
const picture = computed(() => props.videos.match?.youtube_thumbnail_url ?? drawnThumb.value ?? lead.value.youtube_thumbnail_url)

// ── The tiles ───────────────────────────────────────────────────────────────
interface Tile { id: string, label: string, icon: Component, state: string, tone: 'next' | 'live' | 'done' | 'todo' | 'none', to: string | null, tool?: string | null, row: CardRow | null }
const status = computed(() => TAGGING_STATES.find(s => s.id === props.raw?.tagging_status) ?? TAGGING_STATES[0]!)
const tiles = computed<Tile[]>(() => {
  const base = rawId.value ? `/admin/matches/${rawId.value}` : null
  const raw = props.raw
  const tagged = raw?.tagging_status === 'tagged'
  const list: Tile[] = [{
    id: 'raw',
    label: 'Raw',
    icon: Film,
    state: !raw ? 'None' : tagged ? 'Tagged' : raw.tagging_status === 'in_progress' ? 'Tagging' : 'To tag',
    tone: !raw ? 'none' : tagged ? 'done' : raw.tagging_status === 'in_progress' ? 'live' : 'next',
    to: base && `${base}/tag`,
    row: raw,
  }]
  const TOOL: Record<Kind, { label: string, icon: Component, path: string }> = {
    match: { label: 'YouTube', icon: Clapperboard, path: 'publish' },
    highlights: { label: 'Highlights', icon: Sparkles, path: 'highlights' },
    shorts: { label: 'Shorts', icon: Smartphone, path: 'shorts' },
  }
  let nextGiven = list[0]!.tone === 'next' || list[0]!.tone === 'live'
  for (const kind of ['match', 'highlights', 'shorts'] as Kind[]) {
    const v = props.videos[kind] ?? null
    const next = !v && tagged && !nextGiven
    if (next) nextGiven = true
    list.push({
      id: kind,
      label: TOOL[kind].label,
      icon: TOOL[kind].icon,
      state: v ? (v.visibility === 'public' ? 'Public' : 'Hidden') : !raw ? '—' : tagged ? 'To make' : 'After tagging',
      tone: v ? 'done' : next ? 'next' : raw ? 'todo' : 'none',
      to: v ? `/admin/matches/${v.id}` : base && `${base}/${TOOL[kind].path}`,
      tool: base && `${base}/${TOOL[kind].path}`,
      row: v,
    })
  }
  return list
})
const TILE: Record<Tile['tone'], string> = {
  next: 'border-accent/60 bg-accent-soft text-ink shadow-[0_8px_24px_-14px_var(--ui-accent)] hover:border-accent',
  live: 'border-accent/40 bg-accent-soft/60 text-ink hover:border-accent/70',
  done: 'border-line bg-panel text-ink hover:border-line-strong',
  todo: 'border-dashed border-line text-ink-subtle hover:border-line-strong hover:text-ink-muted',
  none: 'border-dashed border-line/60 text-ink-subtle/50 pointer-events-none',
}

function playersOf(row: CardRow) {
  return [...(row.match_players ?? [])]
    .sort((a, b) => a.slot - b.slot)
    .filter(p => p.players && !isHomePlayer(p.players))
    .map(p => ({ slot: p.slot, name: `${p.players!.first_name} ${p.players!.last_name}` }))
}

// ── The menu ────────────────────────────────────────────────────────────────
let menuTimer: ReturnType<typeof setTimeout> | null = null
const menuId = computed(() => `menu-${lead.value.id}`)
function openMenu() {
  if (menuTimer) clearTimeout(menuTimer)
  const menu = document.getElementById(menuId.value)
  if (menu && !menu.matches(':popover-open')) menu.showPopover()
}
function closeMenuSoon() {
  if (menuTimer) clearTimeout(menuTimer)
  menuTimer = setTimeout(() => {
    const menu = document.getElementById(menuId.value)
    if (menu?.matches(':popover-open') && !menu.contains(document.activeElement)) menu.hidePopover()
  }, 220)
}
const closeMenu = (event: MouseEvent) => (event.currentTarget as HTMLElement).closest<HTMLElement>('[popover]')?.hidePopover()
const MENU_ITEM = 'flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-sm text-ink-muted transition-colors duration-150 hover:bg-panel-strong hover:text-ink'
const publicLink = computed(() => `/matches/${(props.videos.match ?? lead.value).id}`)
</script>

<template>
  <li
    ref="el"
    class="match-card group relative grid gap-4 rounded-2xl p-3 glass sm:p-4 lg:grid-cols-[13rem_minmax(0,1fr)_auto]"
    :style="{ animationDelay: `${Math.min(index, 8) * 45}ms` }"
    :data-match-id="lead.id"
  >
    <!-- The card opens the match's pipeline; tiles and the menu sit above this link. -->
    <NuxtLink :to="rawId ? `/admin/matches/${rawId}/pipeline` : `/admin/matches/${lead.id}`" class="absolute inset-0 rounded-2xl" :aria-label="`Open ${title}`" />

    <div class="relative aspect-video overflow-hidden rounded-xl bg-bg-deep ring-1 ring-line">
      <img v-if="picture" :src="picture" alt="" loading="lazy" decoding="async" class="absolute inset-0 h-full w-full object-cover transition-transform duration-700 ease-brand group-hover:scale-[1.04]">
      <span v-else class="absolute inset-0 grid place-items-center text-ink-subtle"><CircleDashed :size="20" aria-hidden="true" /></span>
      <span v-if="lead.youtube_duration_seconds" class="absolute bottom-1.5 right-1.5 rounded bg-black/80 px-1 font-mono text-[10px] tabular-nums text-white">{{ formatDuration(lead.youtube_duration_seconds) }}</span>
    </div>

    <div class="pointer-events-none flex min-w-0 flex-col justify-center gap-2">
      <p class="truncate font-display text-xl font-bold uppercase leading-tight tracking-tight text-ink">
        {{ videos.match?.youtube_title || lead.youtube_title || title }}
      </p>
      <div class="flex flex-wrap items-center gap-1.5">
        <span
          v-if="outcome"
          class="inline-flex items-center rounded-md px-1.5 py-0.5 font-display text-xs font-bold tabular-nums tracking-[0.06em]"
          :class="outcome.state === 'won' ? 'bg-brand text-on-brand shadow-[0_4px_14px_-6px_var(--ui-accent)]' : outcome.state === 'lost' ? 'bg-ink/10 text-ink-muted' : 'border border-dashed border-line text-ink-subtle'"
        >{{ outcome.scoreLabel }}</span>
        <span v-for="p in playersOf(lead)" :key="p.slot" class="rounded-md border border-line-strong px-1.5 py-0.5 text-xs text-ink-muted">{{ p.name }}</span>
      </div>

      <!-- Where each video stands; a made one opens its admin page, the rest their tool. -->
      <ul class="pointer-events-auto relative mt-1 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        <li v-for="t in tiles" :key="t.id" class="relative">
          <component
            :is="t.to ? NuxtLink : 'span'"
            :to="t.to ?? undefined"
            class="flex min-h-12 items-center gap-2 rounded-xl border px-2.5 py-1.5 transition-[border-color,background-color,color,box-shadow,transform] duration-200 ease-brand hover:-translate-y-px"
            :class="[TILE[t.tone], t.row && t.id !== 'raw' ? 'pr-9' : '']"
          >
            <span class="grid size-7 shrink-0 place-items-center rounded-lg" :class="t.tone === 'next' ? 'bg-accent text-white' : t.tone === 'done' ? 'bg-ink/10 text-ink' : t.tone === 'live' ? 'bg-accent/25 text-accent' : 'bg-bg-deep'">
              <Check v-if="t.tone === 'done'" :size="13" aria-hidden="true" />
              <component :is="t.icon" v-else :size="13" aria-hidden="true" />
            </span>
            <span class="min-w-0 leading-tight">
              <span class="block font-display text-[0.6875rem] font-bold uppercase tracking-[0.1em]">{{ t.label }}</span>
              <span class="block truncate text-[0.6875rem]" :class="t.tone === 'next' ? 'text-accent' : 'text-ink-subtle'">{{ t.state }}</span>
            </span>
          </component>
          <!-- Made: show or hide it on the site, right here. -->
          <button
            v-if="t.row && t.id !== 'raw'"
            type="button"
            class="absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-lg text-ink-subtle transition-colors duration-150 hover:bg-bg-deep hover:text-ink"
            :title="t.row.visibility === 'public' ? 'Public on the site: click to hide' : 'Hidden on the site: click to publish'"
            :aria-label="`${t.row.visibility === 'public' ? 'Hide' : 'Publish'} the ${t.label} video`"
            @click="emit('visibility', t.row.id, t.row.visibility)"
          >
            <component :is="t.row.visibility === 'public' ? Eye : EyeOff" :size="14" aria-hidden="true" />
          </button>
        </li>
      </ul>
    </div>

    <!-- Hover opens the menu from the button only; the open menu holds itself open. -->
    <div class="relative flex items-start justify-end gap-1.5">
      <button type="button" class="btn btn-sm btn-ghost" aria-haspopup="menu" :style="`anchor-name: --${menuId}`" :aria-label="`Manage ${title}`" @click="openMenu" @mouseenter="openMenu" @mouseleave="closeMenuSoon">
        <Settings2 :size="15" aria-hidden="true" /> Manage
      </button>
      <div :id="menuId" popover class="row-menu w-72 rounded-xl p-2 text-ink glass-menu" :style="`position-anchor: --${menuId}`" @mouseenter="openMenu" @mouseleave="closeMenuSoon">
        <NuxtLink :to="`/admin/matches/${lead.id}/setup`" :class="MENU_ITEM">
          <SlidersHorizontal :size="15" aria-hidden="true" /> Setup
        </NuxtLink>
        <NuxtLink v-if="rawId" :to="`/admin/matches/${rawId}/pipeline`" :class="MENU_ITEM">
          <Workflow :size="15" aria-hidden="true" /> Pipeline
        </NuxtLink>
        <template v-if="raw">
          <div class="my-2 h-px bg-line" />
          <p class="label px-2 pt-1">Tagging</p>
          <VideoTaggingStatusPicker
            full
            class="mt-2"
            :label="`Editing state for ${title}`"
            :model-value="raw.tagging_status"
            @update:model-value="value => emit('status', raw!.id, value)"
          />
        </template>
        <div class="my-2 h-px bg-line" />
        <UiShareButton :to="publicLink" label="Copy public link" :class="MENU_ITEM" @click="closeMenu" />
        <NuxtLink v-if="rawId" :to="`/admin/matches/${rawId}/tag`" :class="MENU_ITEM">
          <Tag :size="15" aria-hidden="true" /> {{ status.id === 'tagged' ? 'Edit the tags' : 'Tag' }}
        </NuxtLink>
        <NuxtLink v-for="t in tiles.filter(t => t.row && t.tool)" :key="t.id" :to="t.tool!" :class="MENU_ITEM">
          <component :is="t.icon" :size="15" aria-hidden="true" /> Edit the {{ t.label }} video
        </NuxtLink>
      </div>
    </div>
  </li>
</template>

<style scoped>
.match-card {
  animation: card-in 520ms var(--ease-brand) both;
  transition: border-color 220ms var(--ease-brand), box-shadow 320ms var(--ease-brand), transform 220ms var(--ease-brand);
}
.match-card:hover {
  border-color: color-mix(in oklab, var(--ui-accent) 32%, var(--ui-line));
  box-shadow: 0 18px 50px -30px color-mix(in oklab, var(--ui-accent) 80%, transparent);
}
@keyframes card-in {
  from { opacity: 0; transform: translate3d(0, 10px, 0); }
}
@media (prefers-reduced-motion: reduce) {
  .match-card { animation: none; }
}
</style>

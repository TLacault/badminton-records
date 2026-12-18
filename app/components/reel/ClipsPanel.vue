<script setup lang="ts">
import type { BreakInput, DerivedMatch, RallyState } from '~~/shared/badminton'
import type { ReelClip as Clip } from '~~/shared/reel'
import { ArrowDownWideNarrow, Check, Eye, FileVideo, Plus, Star, Undo2, Upload, Wand2 } from '@lucide/vue'
import { highlightSpans } from '~~/shared/badminton'
import { DEFAULT_LEAD_SECONDS, DEFAULT_TAIL_SECONDS, isNeutral } from '~~/shared/reel'

/**
 * The Shots tab, beside the timeline: the selected shot's look, then the
 * match's rallies as the camera roll — click one to watch it on the stage,
 * + (or double-click, or Enter while it plays) to drop it into the film after
 * the selected shot or the one under the playhead. Cutting, trimming and
 * ordering happen on the timeline.
 */

const props = defineProps<{
  clips: Clip[]
  selected: Clip | null
  derived: DerivedMatch | null
  breaks: BreakInput[]
  /** The rally playing on the stage as a preview, if any. */
  previewIdx: number | null
  /** An edit made elsewhere, imported: the shots are cut from it, the rallies step aside. */
  imported: { name: string, duration: number } | null
  /** 0–1 while an import is being prepared, else null. */
  importing: number | null
  importError: string | null
}>()

const emit = defineEmits<{
  patch: [patch: Partial<Clip>]
  rebuild: [options: { lead: number, tail: number }]
  preview: [idx: number]
  addRally: [idx: number]
  sort: []
  import: [file: File]
  leaveImport: []
}>()

function picked(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) emit('import', file)
}

const lead = ref(DEFAULT_LEAD_SECONDS)
const tail = ref(DEFAULT_TAIL_SECONDS)
const filter = ref<'starred' | 'all'>('starred')

const rallies = computed<RallyState[]>(() => props.derived?.rallyStates ?? [])
const available = computed(() => rallies.value.filter(r => filter.value === 'all' || r.isHighlight))
const highlightCount = computed(() => highlightSpans(rallies.value, props.breaks).length)
/** How many times each rally is already in the film. */
const used = computed(() => {
  const n = new Map<number, number>()
  for (const c of props.clips) if (c.rallyIdx !== null) n.set(c.rallyIdx, (n.get(c.rallyIdx) ?? 0) + 1)
  return n
})


function clock(seconds: number, tenths = false) {
  const whole = Math.max(0, seconds)
  const m = Math.floor(whole / 60)
  const s = whole - m * 60
  return `${m}:${s < 10 ? '0' : ''}${tenths ? s.toFixed(1) : Math.floor(s)}`
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <!-- The selected shot: what the timeline does not show. -->
    <div v-if="selected" class="rounded-xl border border-accent/50 bg-accent-soft p-3">
      <p class="flex items-baseline gap-2">
        <span class="label">Selected shot</span>
        <span class="ml-auto font-mono text-[0.6875rem] tabular-nums text-ink-subtle">
          {{ clock(selected.from, true) }} → {{ clock(selected.to, true) }}<template v-if="selected.speed !== 1"> · {{ selected.speed }}×</template>
        </span>
      </p>
      <div class="mt-3 grid gap-3 sm:grid-cols-2">
        <label class="block sm:col-span-2">
          <span class="label">{{ $t('reel.caption') }}</span>
          <input
            :value="selected.label"
            type="text"
            class="field mt-1.5 !min-h-10 !text-sm"
            :placeholder="selected.score ?? $t('reel.captionPlaceholder')"
            maxlength="120"
            @input="emit('patch', { label: ($event.target as HTMLInputElement).value })"
          >
        </label>
        <label class="block sm:col-span-2">
          <span class="label">{{ $t('reel.zoom') }} · {{ selected.zoom.toFixed(2) }}×</span>
          <input
            type="range"
            min="1"
            max="2"
            step="0.05"
            class="mt-3 w-full accent-[var(--ui-accent)]"
            :value="selected.zoom"
            @input="emit('patch', { zoom: Number(($event.target as HTMLInputElement).value) })"
          >
        </label>
      </div>
      <p class="mt-4 text-[0.6875rem] leading-relaxed text-ink-subtle">Filter for this shot only, under the film's look (Look tab).</p>
      <AdminLookPresets class="mt-2" :model-value="selected.adjust" @update:model-value="adjust => emit('patch', { adjust, grade: 'none' })" />
      <div v-if="selected.adjust && !isNeutral(selected.adjust)" class="mt-3 grid grid-cols-2 gap-3">
        <label v-for="edge in (['adjustIn', 'adjustOut'] as const)" :key="edge" class="block">
          <span class="label">{{ edge === 'adjustIn' ? 'Filter fades in' : 'Filter fades out' }} · {{ (selected[edge] ?? 0).toFixed(1) }}s</span>
          <input
            type="range" min="0" max="3" step="0.1"
            class="mt-3 w-full accent-[var(--ui-accent)]"
            :value="selected[edge] ?? 0"
            @input="emit('patch', { [edge]: Number(($event.target as HTMLInputElement).value) })"
          >
        </label>
      </div>
    </div>

    <!-- An edit made elsewhere (Instagram Edits…): brand it here instead of cutting the match. -->
    <div v-if="imported" class="rounded-xl border border-line bg-panel p-3">
      <p class="flex items-center gap-2">
        <FileVideo :size="15" class="shrink-0 text-accent" aria-hidden="true" />
        <span class="label">Imported edit</span>
        <span class="ml-auto font-mono text-[0.6875rem] tabular-nums text-ink-subtle">{{ clock(imported.duration, true) }}</span>
      </p>
      <p class="mt-1.5 truncate text-sm text-ink">{{ imported.name }}</p>
      <p class="mt-1.5 text-[0.6875rem] leading-relaxed text-ink-subtle">
        The shots are cut from this video (trim, split, speed on the timeline); intro, frame and outro go around it.
        Its picture is centred in the frame's window, its own sound plays at full volume (Music tab to change).
      </p>
      <div class="mt-3 flex gap-2">
        <label class="btn btn-sm btn-ghost cursor-pointer">
          <Upload :size="14" aria-hidden="true" /> Replace…
          <input type="file" accept="video/*" class="sr-only" @change="picked">
        </label>
        <button type="button" class="btn btn-sm btn-ghost" @click="emit('leaveImport')">
          <Undo2 :size="14" aria-hidden="true" /> Back to the match's rallies
        </button>
      </div>
    </div>
    <label v-else class="btn btn-sm btn-ghost w-full cursor-pointer" :class="importing !== null ? 'pointer-events-none opacity-60' : ''">
      <Upload :size="14" aria-hidden="true" />
      {{ importing !== null ? `Preparing the edit · ${Math.round(importing * 100)}%` : 'Import an edit made elsewhere (Instagram Edits…)' }}
      <input type="file" accept="video/*" class="sr-only" :disabled="importing !== null" @change="picked">
    </label>
    <p v-if="importError" class="-mt-2 text-xs text-red-400">{{ importError }}</p>

    <template v-if="!imported">
    <!-- The camera roll: every rally of the match. -->
    <div>
      <div class="flex items-center gap-2">
        <p class="label">
          Rallies
        </p>
        <div class="ml-auto flex rounded-lg border border-line bg-bg-deep p-0.5" role="group">
          <button
            v-for="f in ['starred', 'all'] as const"
            :key="f"
            type="button"
            class="rounded-md px-2.5 py-1 font-display text-[0.625rem] font-semibold uppercase tracking-[0.08em] transition-colors"
            :class="filter === f ? 'bg-brand text-on-brand' : 'text-ink-muted hover:text-ink'"
            :aria-pressed="filter === f"
            @click="filter = f"
          >
            {{ f === 'starred' ? $t('reel.starredOnly') : 'All' }}
          </button>
        </div>
        <button
          type="button"
          class="btn btn-sm btn-ghost !min-h-8"
          :disabled="clips.length < 2"
          :title="$t('reel.sort')"
          @click="emit('sort')"
        >
          <ArrowDownWideNarrow :size="14" aria-hidden="true" />
        </button>
      </div>

      <ul class="mt-2 max-h-[22rem] overflow-y-auto rounded-xl border border-line">
        <li v-for="rally in available" :key="rally.idx" class="flex items-center border-b border-line/60 last:border-b-0" :class="previewIdx === rally.idx ? 'bg-accent-soft' : ''">
          <button
            type="button"
            class="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-accent-soft"
            :title="'Click to watch, double-click to add'"
            @click="emit('preview', rally.idx)"
            @dblclick="emit('addRally', rally.idx)"
          >
            <Star :size="12" class="shrink-0" :class="rally.isHighlight ? 'fill-accent text-accent' : 'text-ink-subtle'" aria-hidden="true" />
            <span class="font-display text-xs font-semibold uppercase tracking-[0.08em] text-ink-subtle">S{{ rally.setNumber }}</span>
            <span class="font-display text-sm font-bold tabular-nums text-ink">{{ rally.scoreAfter[0] }}–{{ rally.scoreAfter[1] }}</span>
            <Eye v-if="previewIdx === rally.idx" :size="13" class="text-accent" aria-hidden="true" />
            <span v-if="used.get(rally.idx)" class="flex items-center gap-0.5 rounded bg-us/30 px-1 font-mono text-[0.625rem] text-ink-muted">
              <Check :size="10" aria-hidden="true" />{{ used.get(rally.idx)! > 1 ? used.get(rally.idx) : '' }}
            </span>
            <span class="ml-auto font-mono text-[0.6875rem] tabular-nums text-ink-subtle">
              {{ (rally.endsAtSeconds - rally.startsAtSeconds).toFixed(0) }}s · {{ clock(rally.startsAtSeconds) }}
            </span>
          </button>
          <button
            type="button"
            class="grid size-9 shrink-0 place-items-center text-accent transition-colors hover:bg-accent-soft"
            :aria-label="`Add S${rally.setNumber} ${rally.scoreAfter[0]}–${rally.scoreAfter[1]}`"
            @click="emit('addRally', rally.idx)"
          >
            <Plus :size="15" aria-hidden="true" />
          </button>
        </li>
      </ul>
      <p v-if="!available.length" class="mt-2 text-center text-xs text-ink-subtle">
        {{ $t('reel.noPoints') }}
      </p>
    </div>

    <!-- Every starred point at once (what Highlights starts from). -->
    <details class="rounded-xl border border-line bg-panel p-3" :open="!clips.length">
      <summary class="flex cursor-pointer items-center gap-2 font-display text-sm font-semibold uppercase tracking-[0.1em] text-ink">
        <Wand2 :size="15" class="shrink-0 text-accent" aria-hidden="true" />
        {{ $t('reel.fromHighlights') }}
        <span class="ml-auto font-mono text-xs tabular-nums text-ink-subtle">{{ highlightCount }}</span>
      </summary>
      <div class="mt-3 grid grid-cols-2 gap-3">
        <label class="block">
          <span class="label">{{ $t('reel.lead') }} · {{ lead.toFixed(1) }}s</span>
          <input v-model.number="lead" type="range" min="0" max="5" step="0.1" class="mt-2 w-full accent-[var(--ui-accent)]">
        </label>
        <label class="block">
          <span class="label">{{ $t('reel.tail') }} · {{ tail.toFixed(1) }}s</span>
          <input v-model.number="tail" type="range" min="0" max="5" step="0.1" class="mt-2 w-full accent-[var(--ui-accent)]">
        </label>
      </div>
      <button
        type="button"
        data-testid="reel-rebuild"
        class="btn btn-primary btn-sm mt-3 w-full"
        :disabled="!highlightCount"
        @click="emit('rebuild', { lead, tail })"
      >
        <Wand2 :size="15" aria-hidden="true" />
        {{ clips.length ? $t('reel.rebuild') : $t('reel.build') }}
      </button>
      <p v-if="clips.length" class="mt-1.5 text-center text-[0.6875rem] text-ink-subtle">
        {{ $t('reel.rebuildHint') }}
      </p>
    </details>
    </template>
  </div>
</template>

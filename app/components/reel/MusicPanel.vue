<script setup lang="ts">
import type { ReelSong } from '~~/shared/reel'
import { Music, Trash2, Upload, Wand2 } from '@lucide/vue'
import { songSpan } from '~~/shared/reel'

/**
 * The music tracks. Each song added lands on its own lane under the film, at
 * the playhead; the timeline is where it is moved, trimmed, faded and turned
 * up or down by hand. This panel is the exact version of the same: numbers to
 * the millisecond and frame nudges, for lining a beat up on a hit.
 */

const props = defineProps<{
  songs: ReelSong[]
  selected: ReelSong | null
  /** Film length and playhead, for where a new song goes and how long it plays. */
  film: number
  playhead: number
  canDownload: boolean
  importing: boolean
  progress: number | null
  error: string | null
  /** The footage's own sound level (matchAudio). */
  soundVolume: number
  /** The intro's and outro's sound level (brandAudio). */
  brandVolume: number
}>()

const emit = defineEmits<{
  importUrl: [url: string]
  importFile: [file: File]
  select: [id: string]
  patch: [patch: Partial<ReelSong>]
  remove: []
  autoFit: []
  soundVolume: [value: number]
  brandVolume: [value: number]
}>()

const url = ref('')
const FRAME = 1 / 60

function onFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) emit('importFile', file)
}

function clock(seconds: number) {
  const whole = Math.max(0, seconds)
  const m = Math.floor(whole / 60)
  const s = whole - m * 60
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`
}

const r3 = (v: number) => Math.round(v * 1000) / 1000

function nudge(field: 'at' | 'startAt', delta: number) {
  if (!props.selected) return
  emit('patch', { [field]: r3(Math.max(0, props.selected[field] + delta)) })
}

function number(field: 'at' | 'startAt' | 'length', event: Event) {
  const value = Number((event.target as HTMLInputElement).value)
  if (Number.isFinite(value)) emit('patch', { [field]: r3(Math.max(field === 'length' ? 0.2 : 0, value)) })
}

const span = computed(() => (props.selected ? songSpan(props.selected, props.film) : null))
const NUDGES = [[-0.1, '−0.1s'], [-FRAME, '−1f'], [FRAME, '+1f'], [0.1, '+0.1s']] as const
</script>

<template>
  <div class="flex flex-col gap-4">
    <!-- Adding: a link fetched on this host, or a file. Each song is a new track at the playhead. -->
    <div>
      <form class="flex gap-2" @submit.prevent="url.trim() && emit('importUrl', url.trim())">
        <input
          v-model="url"
          type="url"
          inputmode="url"
          class="field !min-h-10 flex-1 !text-sm"
          :placeholder="$t('reel.musicPlaceholder')"
          :aria-label="$t('reel.musicUrl')"
        >
        <button type="submit" class="btn btn-primary btn-sm shrink-0" :disabled="importing || !url.trim() || !canDownload">
          <Music :size="15" aria-hidden="true" />
          {{ importing ? $t('reel.importing') : $t('reel.import') }}
        </button>
      </form>
      <label class="mt-2 flex cursor-pointer items-center gap-2 text-xs text-ink-subtle transition-colors hover:text-accent">
        <Upload :size="14" aria-hidden="true" />
        {{ $t('reel.musicFile') }}
        <input type="file" accept="audio/*,video/*" class="sr-only" :disabled="importing" @change="onFile">
      </label>
      <p class="mt-1.5 text-[0.6875rem] text-ink-subtle">
        Each song goes on its own track, starting at the playhead ({{ clock(playhead) }}).
      </p>
      <p v-if="!canDownload" class="mt-1 text-xs text-ink-subtle">
        {{ $t('reel.musicNoHost') }}
      </p>
      <div v-if="importing" class="mt-3 h-1 overflow-hidden rounded-full bg-bg-deep">
        <div class="h-full rounded-full bg-accent transition-[width] duration-300" :style="{ width: `${Math.round((progress ?? 0) * 100)}%` }" />
      </div>
      <p v-if="error" class="mt-2 text-xs text-accent">
        {{ error }}
      </p>
    </div>

    <!-- The tracks. -->
    <ul v-if="songs.length" class="overflow-hidden rounded-xl border border-line">
      <li v-for="song in songs" :key="song.id">
        <button
          type="button"
          class="flex w-full items-center gap-2 border-b border-line/60 px-3 py-2 text-left transition-colors last:border-b-0 hover:bg-accent-soft"
          :class="song.id === selected?.id ? 'bg-accent-soft' : ''"
          @click="emit('select', song.id)"
        >
          <Music :size="13" class="shrink-0 text-them" aria-hidden="true" />
          <span class="min-w-0 flex-1 truncate text-sm text-ink">{{ song.title || 'Song' }}</span>
          <span class="font-mono text-[0.6875rem] tabular-nums text-ink-subtle">
            {{ clock(songSpan(song, film).from) }} → {{ clock(songSpan(song, film).to) }} · {{ Math.round(song.volume * 100) }}%
          </span>
        </button>
      </li>
    </ul>

    <!-- The selected track, to the millisecond. -->
    <div v-if="selected && span" class="rounded-xl border border-accent/50 bg-accent-soft p-3">
      <p class="truncate font-display text-sm font-semibold text-ink">
        {{ selected.title || 'Song' }}
      </p>

      <div class="mt-3 grid gap-3">
        <div v-for="field in (['at', 'startAt'] as const)" :key="field">
          <span class="label">{{ field === 'at' ? 'Comes in at (film)' : 'From (song)' }}</span>
          <div class="mt-1.5 flex items-center gap-1">
            <input
              type="number"
              step="0.001"
              min="0"
              class="field !min-h-9 w-28 font-mono !text-sm tabular-nums"
              :value="selected[field].toFixed(3)"
              @change="number(field, $event)"
            >
            <span class="mr-1 text-[0.6875rem] text-ink-subtle">s</span>
            <button
              v-for="[delta, label] in NUDGES"
              :key="label"
              type="button"
              class="btn btn-sm btn-ghost !min-h-8 !px-2 font-mono !text-[0.6875rem] !tracking-normal"
              @click="nudge(field, delta)"
            >
              {{ label }}
            </button>
          </div>
        </div>
        <div>
          <span class="label">Plays for</span>
          <div class="mt-1.5 flex items-center gap-2">
            <input
              type="number"
              step="0.01"
              min="0.2"
              class="field !min-h-9 w-28 font-mono !text-sm tabular-nums"
              :value="(span.to - span.from).toFixed(2)"
              @change="number('length', $event)"
            >
            <span class="text-[0.6875rem] text-ink-subtle">s</span>
            <label class="ml-2 flex cursor-pointer items-center gap-1.5 text-xs text-ink-muted">
              <input type="checkbox" class="size-4 accent-[var(--ui-accent)]" :checked="selected.length === null" @change="emit('patch', { length: ($event.target as HTMLInputElement).checked ? null : Math.round((span.to - span.from) * 100) / 100 })">
              to the end
            </label>
          </div>
        </div>

        <label class="block">
          <span class="label">{{ $t('reel.musicVolume') }} · {{ Math.round(selected.volume * 100) }}%</span>
          <input type="range" min="0" max="1.5" step="0.01" class="mt-2 w-full accent-[var(--ui-accent)]" :value="selected.volume" @input="emit('patch', { volume: Number(($event.target as HTMLInputElement).value) })">
        </label>
        <div class="grid grid-cols-2 gap-3">
          <label class="block">
            <span class="label">{{ $t('reel.fadeIn') }} · {{ selected.fadeIn.toFixed(1) }}s</span>
            <input type="range" min="0" max="10" step="0.1" class="mt-2 w-full accent-[var(--ui-accent)]" :value="selected.fadeIn" @input="emit('patch', { fadeIn: Number(($event.target as HTMLInputElement).value) })">
          </label>
          <label class="block">
            <span class="label">{{ $t('reel.fadeOut') }} · {{ selected.fadeOut.toFixed(1) }}s</span>
            <input type="range" min="0" max="10" step="0.1" class="mt-2 w-full accent-[var(--ui-accent)]" :value="selected.fadeOut" @input="emit('patch', { fadeOut: Number(($event.target as HTMLInputElement).value) })">
          </label>
        </div>
        <label class="flex cursor-pointer items-center gap-2 text-xs text-ink-muted">
          <input type="checkbox" class="size-4 accent-[var(--ui-accent)]" :checked="selected.loop" @change="emit('patch', { loop: ($event.target as HTMLInputElement).checked })">
          {{ $t('reel.loopMusic') }}
        </label>
        <div class="flex gap-2">
          <button type="button" class="btn btn-sm btn-ghost" title="Start the song on its loudest stretch for the length it plays" @click="emit('autoFit')">
            <Wand2 :size="14" aria-hidden="true" /> {{ $t('reel.autoFit') }}
          </button>
          <button type="button" class="btn btn-sm btn-ghost ml-auto" @click="emit('remove')">
            <Trash2 :size="14" aria-hidden="true" /> Remove
          </button>
        </div>
      </div>
    </div>

    <!-- The footage's own sound: squeaks and shuttle, or an imported edit's whole mix. -->
    <label class="block">
      <span class="label">Video sound · {{ Math.round(soundVolume * 100) }}%</span>
      <input type="range" min="0" max="1.5" step="0.01" class="mt-2 w-full accent-[var(--ui-accent)]" :value="soundVolume" @input="emit('soundVolume', Number(($event.target as HTMLInputElement).value))">
      <span class="mt-1 block text-[0.6875rem] text-ink-subtle">{{ $t('reel.matchAudioHint') }}</span>
    </label>

    <!-- The intro's and outro's whooshes and hits. -->
    <label class="block">
      <span class="label">{{ $t('reel.brandAudio') }} · {{ Math.round(brandVolume * 100) }}%</span>
      <input type="range" min="0" max="1.5" step="0.01" class="mt-2 w-full accent-[var(--ui-accent)]" :value="brandVolume" @input="emit('brandVolume', Number(($event.target as HTMLInputElement).value))">
      <span class="mt-1 block text-[0.6875rem] text-ink-subtle">{{ $t('reel.brandAudioHint') }}</span>
    </label>
  </div>
</template>

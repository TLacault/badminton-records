<script setup lang="ts">
import type { Database } from '~/types/database.types'
import { CalendarDays, Check, CircleAlert, FolderSearch, LoaderCircle, Pause, Play, Upload, Workflow } from '@lucide/vue'

/**
 * A training session, end to end: the day's recordings go up to YouTube from a
 * folder on this machine (unlisted = raw, dated to the session), then every
 * raw of the day runs its pipeline from here. Each match keeps its own chain
 * (the same state as its own pipeline page); renders go one at a time across
 * all of them. Raws already on YouTube simply show up in the list.
 */
definePageMeta({ middleware: 'admin', layout: 'admin', wide: true, pageTransition: false })

const route = useRoute()
const date = computed(() => String(route.params.date))
const client = useSupabaseClient<Database>()

const { data: raws, refresh } = await useAsyncData(`session-${date.value}`, async () => {
  const { data } = await client.from('matches').select('id').eq('played_on', date.value).eq('video_kind', 'raw').order('youtube_published_at', { ascending: true })
  return data ?? []
}, { watch: [date] })

// ── The chains ──────────────────────────────────────────────────────────────

interface Chain { start: () => Promise<void>, pause: () => void, active: boolean, allDone: boolean, turns: number, doneCount: number, total: number, height: number }
const chains = shallowRef<Record<string, Chain | null>>({})
function keep(id: string, el: unknown) {
  if (chains.value[id] !== el) chains.value = { ...chains.value, [id]: el as Chain | null }
}
const list = computed(() => Object.values(chains.value).filter((c): c is Chain => !!c))
const anyActive = computed(() => list.value.some(c => c.active))
const turns = computed(() => list.value.reduce((n, c) => n + c.turns, 0))
const done = computed(() => list.value.reduce((n, c) => n + c.doneCount, 0))
const total = computed(() => list.value.reduce((n, c) => n + c.total, 0))

const HEIGHTS = [2160, 1440, 1080, 720] as const
const height = ref<number>(2160)
watch(height, h => list.value.forEach(c => (c.height = h)))

async function startAll() {
  if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission()
  for (const c of list.value) {
    c.height = height.value
    if (!c.active && !c.allDone) c.start()
  }
}
const pauseAll = () => list.value.forEach(c => c.active && c.pause())

useHead({ title: computed(() => `${turns.value ? '● ' : anyActive.value ? '▶ ' : ''}Session`) }, { tagPriority: 'critical' })

function goTo(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) navigateTo(`/admin/sessions/${value}`)
}

// ── Recordings to upload ────────────────────────────────────────────────────

const DIR_KEY = 'ust-session-dir-v1'
const UPLOADED_KEY = 'ust-session-uploaded-v1'
interface Recording { name: string, path: string, bytes: number, title: string, pick: boolean, state: 'idle' | 'queued' | 'running' | 'done' | 'error', progress: number, message: string, videoId?: string }
const dir = ref('')
const recordings = ref<Recording[]>([])
const listing = ref(false)
const listError = ref<string | null>(null)
const uploading = ref(false)
/** Path → video id: a recording uploaded once is not offered again. */
const uploaded = ref<Record<string, string>>({})

const errorText = (cause: unknown) => (cause as { data?: { statusMessage?: string } })?.data?.statusMessage ?? (cause instanceof Error ? cause.message : String(cause))
const size = (bytes: number) => bytes > 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`

onMounted(() => {
  dir.value = localStorage.getItem(DIR_KEY) ?? '~/Videos'
  uploaded.value = JSON.parse(localStorage.getItem(UPLOADED_KEY) ?? '{}')
})

async function listFolder() {
  listing.value = true
  listError.value = null
  try {
    const res = await $fetch<{ dir: string, files: { name: string, path: string, bytes: number }[] }>('/api/session/files', { query: { dir: dir.value } })
    localStorage.setItem(DIR_KEY, dir.value)
    recordings.value = res.files.map(f => ({
      ...f,
      title: f.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').slice(0, 100),
      pick: !uploaded.value[f.path],
      state: uploaded.value[f.path] ? 'done' : 'idle',
      progress: uploaded.value[f.path] ? 1 : 0,
      message: uploaded.value[f.path] ? 'Already uploaded' : '',
      videoId: uploaded.value[f.path],
    }))
    if (!res.files.length) listError.value = `No videos in ${res.dir}`
  }
  catch (cause) {
    listError.value = errorText(cause)
  }
  finally {
    listing.value = false
  }
}

const picked = computed(() => recordings.value.filter(r => r.pick && r.state !== 'done'))
const canUpload = computed(() => !uploading.value && picked.value.length > 0 && picked.value.every(r => r.title.trim() && r.title.length <= 100 && !/[<>]/.test(r.title)))

/** One after the other, so the first match can start its chain while the next goes up. */
async function uploadAll() {
  uploading.value = true
  const queue = picked.value
  queue.forEach(r => Object.assign(r, { state: 'queued', message: 'Waiting', progress: 0 }))
  try {
    for (const r of queue) await uploadOne(r)
  }
  finally {
    uploading.value = false
  }
}

async function uploadOne(r: Recording) {
  r.state = 'running'
  r.message = 'Starting the upload'
  try {
    const { job } = await $fetch<{ job: { id: string } }>('/api/session/upload', { method: 'POST', body: { path: r.path, title: r.title.trim() } })
    while (true) {
      const j = await $fetch<{ state: string, progress: number | null, message: string, error: string | null, result: { videoId?: string } | null }>(`/api/reel/job/${job.id}`)
      if (j.state === 'running') {
        r.progress = j.progress ?? 0
        r.message = j.message
        await new Promise(res => setTimeout(res, 1500))
        continue
      }
      if (j.state === 'error' || !j.result?.videoId) throw new Error(j.error ?? 'The upload failed')
      r.videoId = j.result.videoId
      break
    }
    uploaded.value = { ...uploaded.value, [r.path]: r.videoId! }
    localStorage.setItem(UPLOADED_KEY, JSON.stringify(uploaded.value))
    // On the site at once, as this session's raw (the import dates it to the upload day).
    r.message = 'Importing it'
    await $fetch('/api/youtube/import' as string, { method: 'POST', body: { include: [r.videoId] } })
    await client.from('matches').update({ played_on: date.value }).eq('youtube_video_id', r.videoId!)
    await refresh()
    Object.assign(r, { state: 'done', progress: 1, message: 'Uploaded, in the session below' })
  }
  catch (cause) {
    Object.assign(r, { state: 'error', message: errorText(cause) })
  }
}
</script>

<template>
  <div>
    <AdminToolHeader :icon="Workflow" :subtitle="`${raws?.length ?? 0} match${raws?.length === 1 ? '' : 'es'}${total ? ` · ${done} of ${total} steps done` : ''}${turns ? ` · ${turns} need${turns > 1 ? '' : 's'} you` : ''}`">
      <template #title>
        <h1 class="flex items-center gap-3 font-display text-2xl font-bold uppercase leading-tight tracking-tight sm:text-3xl">
          Session · {{ formatDateLong(`${date}T12:00`) }}
        </h1>
      </template>
      <template #actions>
        <label class="flex items-center gap-2" title="Another day">
          <CalendarDays :size="14" class="text-ink-subtle" aria-hidden="true" />
          <input type="date" class="field !min-h-8 !py-1 text-sm" :value="date" @change="goTo(($event.target as HTMLInputElement).value)">
        </label>
        <label class="flex items-center gap-2">
          <span class="text-[0.6875rem] text-ink-subtle">Quality</span>
          <select v-model.number="height" class="field !min-h-8 !py-1 text-sm" :disabled="anyActive">
            <option v-for="h in HEIGHTS" :key="h" :value="h">{{ h === 2160 ? '4K' : `${h}p` }}</option>
          </select>
        </label>
        <button v-if="!anyActive" type="button" class="btn btn-sm btn-primary" :disabled="!list.length || list.every(c => c.allDone)" @click="startAll">
          <Play :size="14" aria-hidden="true" /> Start all
        </button>
        <button v-else type="button" class="btn btn-sm btn-ghost" @click="pauseAll">
          <Pause :size="14" aria-hidden="true" /> Pause all
        </button>
      </template>
    </AdminToolHeader>

    <!-- The day's recordings, from a folder on this machine. -->
    <section class="mt-5 rounded-2xl border border-line bg-bg-deep/40 p-4" aria-label="Upload recordings">
      <div class="flex items-center gap-2">
        <Upload :size="15" class="text-accent" aria-hidden="true" />
        <h2 class="flex-1 font-display text-sm font-bold uppercase tracking-[0.1em]">Upload the recordings</h2>
        <span class="text-[0.6875rem] text-ink-subtle">Unlisted, as raws of this day</span>
      </div>
      <form class="mt-3 flex gap-2" @submit.prevent="listFolder">
        <input v-model="dir" class="field flex-1 font-mono text-sm" placeholder="~/Videos/2026-11-28" aria-label="Folder on this machine" spellcheck="false">
        <button type="submit" class="btn btn-sm btn-ghost" :disabled="listing || !dir.trim()">
          <LoaderCircle v-if="listing" :size="13" class="animate-spin" aria-hidden="true" />
          <FolderSearch v-else :size="13" aria-hidden="true" /> List videos
        </button>
      </form>
      <p v-if="listError" class="mt-2 text-xs text-accent" role="alert">{{ listError }}</p>

      <ul v-if="recordings.length" class="mt-3 flex flex-col gap-1.5">
        <li v-for="r in recordings" :key="r.path" class="rounded-xl border border-line bg-bg px-3 py-2">
          <div class="flex items-center gap-3">
            <input v-model="r.pick" type="checkbox" class="size-4 accent-[var(--ui-accent)]" :disabled="r.state !== 'idle' && r.state !== 'error'" :aria-label="`Upload ${r.name}`">
            <input v-model="r.title" maxlength="100" class="field flex-1 !min-h-8 !py-1 text-sm" :disabled="r.state !== 'idle' && r.state !== 'error'" :aria-label="`Title for ${r.name}`">
            <span class="hidden w-56 truncate font-mono text-[0.6875rem] text-ink-subtle md:block" :title="r.path">{{ r.name }}</span>
            <span class="w-16 text-right font-mono text-[0.6875rem] tabular-nums text-ink-subtle">{{ size(r.bytes) }}</span>
            <span class="grid size-6 place-items-center">
              <Check v-if="r.state === 'done'" :size="14" class="text-brand" aria-hidden="true" />
              <CircleAlert v-else-if="r.state === 'error'" :size="14" class="text-accent" aria-hidden="true" />
              <LoaderCircle v-else-if="r.state === 'running'" :size="14" class="animate-spin text-accent" aria-hidden="true" />
            </span>
          </div>
          <div v-if="r.state === 'running'" class="mt-2 h-1 overflow-hidden rounded-full bg-bg-deep">
            <div class="h-full rounded-full bg-gradient-to-r from-brand to-accent transition-[width] duration-500 ease-brand" :style="{ width: `${Math.max(2, r.progress * 100)}%` }" />
          </div>
          <p v-if="r.message" class="mt-1 truncate text-[0.6875rem]" :class="r.state === 'error' ? 'text-accent' : 'text-ink-subtle'">{{ r.message }}</p>
        </li>
      </ul>
      <div v-if="recordings.length" class="mt-3 flex items-center justify-end gap-3">
        <span class="text-[0.6875rem] text-ink-subtle">The title is the match's name on YouTube and on the site</span>
        <button type="button" class="btn btn-sm btn-primary" :disabled="!canUpload" @click="uploadAll">
          <UiYouTubeGlyph :size="14" /> Upload {{ picked.length }} to YouTube
        </button>
      </div>
    </section>

    <!-- Every raw of the day, each with its own chain. -->
    <div class="mt-8 flex flex-col gap-10">
      <AdminPipeline
        v-for="m in raws"
        :key="m.id"
        :ref="(el: unknown) => keep(m.id, el)"
        :match-id="m.id"
        compact
      />
      <p v-if="!raws?.length" class="rounded-2xl border border-dashed border-line px-4 py-10 text-center text-sm text-ink-subtle">
        No raw match on this day yet: upload the recordings above, or import them from YouTube.
      </p>
    </div>
  </div>
</template>

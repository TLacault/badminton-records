<script setup lang="ts">
import type { Database } from '~/types/database.types'
import { proxyRefs } from 'vue'
import { CalendarDays, LoaderCircle, Pause, Play, Trash2, Workflow } from '@lucide/vue'

/**
 * A training session, end to end: every raw of the day runs its pipeline from
 * here. Each match keeps its own chain (the same state as its own pipeline
 * page); renders go one at a time across all of them. Raws already on YouTube simply show up in the list.
 */
definePageMeta({ middleware: 'admin', layout: 'admin', wide: true, pageTransition: false })

const route = useRoute()
const date = computed(() => String(route.params.date))
const client = useSupabaseClient<Database>()

const { data: raws } = await useAsyncData(`session-${date.value}`, async () => {
  const { data } = await client.from('matches').select('id').eq('played_on', date.value).eq('video_kind', 'raw').order('youtube_published_at', { ascending: true })
  return data ?? []
}, { watch: [date] })

// ── The chains ──────────────────────────────────────────────────────────────

interface Chain { start: () => Promise<void>, pause: () => void, wipeLocal: () => Promise<void>, listLocalFiles: () => Promise<void>, localFiles: { name: string, bytes: number }[] | null, title: string, active: boolean, allDone: boolean, turns: number, doneCount: number, total: number, height: number }
const chains = shallowRef<Record<string, Chain | null>>({})
/** Each chain's API, handed over by its `ready` event (refs unwrapped). */
function keep(id: string, api: object) {
  chains.value = { ...chains.value, [id]: proxyRefs(api) as unknown as Chain }
}
const list = computed(() => (raws.value ?? []).map(m => chains.value[m.id]).filter((c): c is Chain => !!c))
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

// Every match's local files at once, once the session is finished. Listed on
// hover per match; two clicks, the second within 4 s.
const listed = ref(false)
const withFiles = computed(() => list.value.filter(c => c.localFiles?.length))
const localTotal = computed(() => list.value.reduce((n, c) => n + (c.localFiles ?? []).reduce((m, f) => m + f.bytes, 0), 0))
const gb = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`
async function listAll() {
  await Promise.all(list.value.map(c => c.listLocalFiles()))
  listed.value = true
}
const confirmClear = ref(false)
const clearing = ref(false)
let clearTimer: ReturnType<typeof setTimeout> | null = null
async function deleteAll() {
  if (!confirmClear.value) {
    confirmClear.value = true
    clearTimer = setTimeout(() => (confirmClear.value = false), 4000)
    return
  }
  if (clearTimer) clearTimeout(clearTimer)
  confirmClear.value = false
  clearing.value = true
  try {
    await Promise.all(list.value.map(c => c.wipeLocal().catch(() => {})))
  }
  finally {
    clearing.value = false
  }
}

useHead({ title: computed(() => `${turns.value ? '● ' : anyActive.value ? '▶ ' : ''}Session`) }, { tagPriority: 'critical' })

function goTo(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) navigateTo(`/admin/sessions/${value}`)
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
        <div class="group relative" @mouseenter="listAll" @focusin="listAll">
          <button type="button" class="btn btn-sm" :class="confirmClear ? 'btn-primary' : 'btn-ghost'" :disabled="anyActive || clearing || !list.length" @click="deleteAll">
            <component :is="clearing ? LoaderCircle : Trash2" :size="14" :class="clearing ? 'animate-spin' : ''" aria-hidden="true" />
            {{ confirmClear ? 'Click again to delete' : 'Delete all local files' }}
          </button>
          <div class="pointer-events-none absolute right-0 top-full z-30 mt-2 hidden w-max max-w-lg rounded-xl p-3 text-xs glass-menu group-hover:block group-focus-within:block" role="tooltip">
            <p v-if="!listed" class="text-ink-subtle">Listing…</p>
            <p v-else-if="!withFiles.length" class="text-ink-subtle">Nothing on this machine for this session.</p>
            <template v-else>
              <p class="mb-1.5 text-ink-muted">Deletes from this machine ({{ gb(localTotal) }}), not from YouTube:</p>
              <div v-for="c in withFiles" :key="c.title" class="mt-1.5">
                <p class="truncate font-semibold text-ink">{{ c.title }}</p>
                <ul class="flex flex-col gap-0.5">
                  <li v-for="f in c.localFiles!" :key="f.name" class="flex justify-between gap-4 pl-2">
                    <span class="truncate font-mono">{{ f.name }}</span><span class="shrink-0 tabular-nums text-ink-subtle">{{ gb(f.bytes) }}</span>
                  </li>
                </ul>
              </div>
            </template>
          </div>
        </div>
        <button v-if="!anyActive" type="button" class="btn btn-sm btn-primary" :disabled="!list.length || list.every(c => c.allDone)" @click="startAll">
          <Play :size="14" aria-hidden="true" /> Start all
        </button>
        <button v-else type="button" class="btn btn-sm btn-ghost" @click="pauseAll">
          <Pause :size="14" aria-hidden="true" /> Pause all
        </button>
      </template>
    </AdminToolHeader>

    <!-- Every raw of the day, each with its own chain. -->
    <div class="mt-8 flex flex-col gap-10">
      <AdminPipeline
        v-for="m in raws"
        :key="m.id"
        @ready="(api: object) => keep(m.id, api)"
        :match-id="m.id"
        compact
      />
      <p v-if="!raws?.length" class="rounded-2xl border border-dashed border-line px-4 py-10 text-center text-sm text-ink-subtle">
        No raw match on this day yet: upload them to YouTube, then pull them in.
      </p>
    </div>
  </div>
</template>

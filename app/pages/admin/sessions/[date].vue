<script setup lang="ts">
import type { Database } from '~/types/database.types'
import { CalendarDays, Pause, Play, Workflow } from '@lucide/vue'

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
        No raw match on this day yet: upload them to YouTube, then pull them in.
      </p>
    </div>
  </div>
</template>

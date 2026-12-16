<script setup lang="ts">
import type { Database } from '~/types/database.types'
import type { KitKind, RenderNote } from '~/utils/pipelineKit'
import { AlignLeft, BellRing, Check, ChevronDown, ChevronRight, CircleAlert, Clapperboard, Copy, Download, ExternalLink, Film, FolderOpen, LoaderCircle, Pause, Play, RefreshCw, RotateCcw, Smartphone, Square, Trash2, Sparkles, Tag, Upload, Wand2, Workflow } from '@lucide/vue'
import type { ThumbnailSpec } from '~/utils/thumbnail'
import { thumbnailFiles } from '~/utils/thumbnail'
import { emptyProject } from '~~/shared/reel'
import { defaultThumbnailLines, familyOf, linkFullMatch, readSettings, thumbnailLines } from '~~/shared/publish'
const PublishTool = defineAsyncComponent(() => import('~/pages/admin/matches/[id]/publish.vue'))

/**
 * The whole chain for one raw match, run from this tab, as four docks: the raw
 * (download, tagging), then YouTube, Highlights and Shorts (make, upload).
 * The three videos only wait for the raw; renders run one at a time, the
 * waits for Tim run side by side. At a step that needs Tim it notifies and
 * polls until the work shows up (tagged in the DB, a Shorts render, the video
 * on the channel, which it then links to the raw).
 *
 * Renders go through the real tools, mounted out of sight, so a pipeline
 * render is the file the tool's Render button makes. Each render fills an
 * upload folder (video, thumbnail, title, description) the dock opens in the
 * file manager. Progress is kept per match in localStorage.
 *
 * A session screen mounts one per match (`compact`): renders still go one at
 * a time across all of them (a Web Lock, which also holds across tabs).
 */
const props = defineProps<{ matchId: string, compact?: boolean }>()
const NuxtLink = resolveComponent('NuxtLink')
const matchId = props.matchId
const client = useSupabaseClient<Database>()

const { data: match, refresh: refreshMatch } = await useAsyncData(`pipeline-${matchId}`, async () => {
  const { data } = await client.from('matches').select('id, title, youtube_title, youtube_video_id, youtube_thumbnail_url, tagging_status, video_kind').eq('id', matchId).maybeSingle()
  return data
})

/** The videos already linked to this raw, for the docks' pictures and links. */
// Not awaited: the lane shows at once, the cards' pictures and links fill in.
const { data: linkedVideos, refresh: refreshLinked } = useAsyncData(`pipeline-linked-${matchId}`, async () => {
  const { data } = await client.from('matches').select('id, video_kind, youtube_video_id, youtube_title, youtube_thumbnail_url, youtube_published_at').eq('source_match_id', matchId)
  return data ?? []
}, { lazy: true })
const linkedOf = (kind: KitKind) => linkedVideos.value?.find(v => v.video_kind === kind) ?? null

// ── Steps ───────────────────────────────────────────────────────────────────

type StepId = 'download' | 'tag' | 'yt-render' | 'yt-upload' | 'hl-render' | 'hl-upload' | 'sh-make' | 'sh-upload'
type Status = 'todo' | 'running' | 'waiting' | 'done' | 'error'
interface StepState { status: Status, message?: string, since?: number }

interface Step {
  id: StepId
  label: string
  /** Needs Tim: notifies and waits for the work to show up. */
  human?: boolean
  /** Renders: one at a time. */
  exclusive?: boolean
  after: StepId[]
  /** Upload steps: the video they wait for. */
  upload?: KitKind
  run: () => Promise<boolean | void>
}

const HEIGHTS = [2160, 1440, 1080, 720] as const
type Height = typeof HEIGHTS[number]

const STORAGE_KEY = `ust-pipeline-v2:${matchId}`
const state = ref<{ height: Height, steps: Partial<Record<StepId, StepState>>, skip?: KitKind[] }>({ height: 2160, steps: {} })
const step = (id: StepId): StepState => state.value.steps[id] ?? { status: 'todo' }
/** Videos left out of this match's chain (only the YouTube edit, say): their steps neither run nor count. */
const skipped = (id: StepId) => !!RENDER_OR_UPLOAD[id] && !!state.value.skip?.includes(RENDER_OR_UPLOAD[id]!)
const included = (kind: KitKind) => !state.value.skip?.includes(kind)
function toggleSkip(kind: KitKind) {
  const skip = state.value.skip ?? []
  state.value.skip = skip.includes(kind) ? skip.filter(k => k !== kind) : [...skip, kind]
}
function set(id: StepId, next: StepState) {
  const was = state.value.steps[id]?.status
  if (next.status === 'running' && was !== 'running') runningSince.set(id, Date.now())
  // How long it took, at this quality: the estimate for next time.
  if (next.status === 'done' && was === 'running' && runningSince.has(id)) {
    took.value = { ...took.value, [`${id}@${state.value.height}`]: Date.now() - runningSince.get(id)! }
    localStorage.setItem(TOOK_KEY, JSON.stringify(took.value))
  }
  if (next.status !== 'running') runningSince.delete(id)
  state.value.steps = { ...state.value.steps, [id]: next }
}

// ── Time left ───────────────────────────────────────────────────────────────

const TOOK_KEY = 'ust-pipeline-took-v1'
/** Last duration of each step, per quality ("hl-render@2160"), on this machine. */
const took = ref<Record<string, number>>({})
const runningSince = new Map<StepId, number>()
/** First progress reading of each job in flight, to measure its pace from. */
const firstSeen = new Map<StepId, { at: number, p: number }>()
const now = ref(Date.now())
const inFlight = (id: StepId) => step(id).status === 'running' || (!!liveFor(id) && liveFor(id)!.state === 'running')

function trackPace() {
  now.value = Date.now()
  for (const s of STEPS) {
    if (!inFlight(s.id)) {
      firstSeen.delete(s.id)
      continue
    }
    const p = progressOf(s.id)
    const first = firstSeen.get(s.id)
    if (!first || p < first.p) firstSeen.set(s.id, { at: now.value, p })
  }
}

/** Running: from its pace (or last time's duration, less what has gone). To do: last time's duration. */
function leftOf(id: StepId): number | null {
  const last = took.value[`${id}@${state.value.height}`] ?? null
  if (inFlight(id)) {
    const first = firstSeen.get(id)
    const paced = first ? timeLeft(first, now.value, progressOf(id)) : null
    if (paced !== null) return paced
    return last === null ? null : Math.max(0, last - (now.value - (runningSince.get(id) ?? now.value)))
  }
  return step(id).status === 'done' || byId[id].human ? null : last
}

/** Everything the chain still has to do on its own (tagging is Tim's, not counted). */
const overallLeft = computed(() => {
  const left = STEPS.filter(s => step(s.id).status !== 'done' && !s.human && !skipped(s.id)).map(s => leftOf(s.id))
  const known = left.filter((ms): ms is number => ms !== null)
  return known.length ? { ms: known.reduce((a, b) => a + b, 0), partial: known.length < left.length } : null
})

// ── Runner ──────────────────────────────────────────────────────────────────

const active = ref(false)
const pauseAsked = ref(false)
const wakers = new Set<() => void>()
const wakeAll = () => [...wakers].forEach(w => w())

/** Sleep that Pause and "Check now" cut short. */
const nap = (ms: number) => new Promise<void>((resolve) => {
  const done = () => {
    clearTimeout(t)
    wakers.delete(done)
    resolve()
  }
  const t = setTimeout(done, ms)
  wakers.add(done)
})

/** Polls until `check` holds; false when paused (past the deadline, it throws). */
async function waitFor(check: () => boolean | Promise<boolean>, every: number, timeout?: { ms: number, message: string }) {
  const end = timeout ? Date.now() + timeout.ms : Infinity
  while (!pauseAsked.value) {
    if (await check()) return true
    if (Date.now() > end) throw new Error(timeout!.message)
    await nap(every)
  }
  return false
}

const source = useReelSource(computed(() => match.value?.youtube_video_id ?? null))
const { refresh: refreshCaps } = useReelCapabilities()

// The tool a render runs through, mounted hidden at the bottom of the page.
const tool = ref<{ ready: boolean, why?: string, progress: number | null, message: string, run: (h: Height) => Promise<void> } | null>(null)
const mounted = ref<'youtube' | 'highlights' | null>(null)
// Renders in flight anywhere in this browser (the render ledger), by video.
const live = { match: useLiveRender(matchId, 'match'), highlights: useLiveRender(matchId, 'highlights'), shorts: useLiveRender(matchId, 'shorts') }
const RENDER_KIND: Partial<Record<StepId, KitKind>> = { 'yt-render': 'match', 'hl-render': 'highlights', 'sh-make': 'shorts' }
const RENDER_OR_UPLOAD: Partial<Record<StepId, KitKind>> = { ...RENDER_KIND, 'yt-upload': 'match', 'hl-upload': 'highlights', 'sh-upload': 'shorts' }
const liveFor = (id: StepId) => (RENDER_KIND[id] ? live[RENDER_KIND[id]!].value : null)

/** Freezes or thaws the render where it is; the ledger shows it on its next poll. */
async function pauseRender(id: StepId, paused: boolean) {
  const l = liveFor(id)
  if (!l?.jobId) return
  await $fetch(`/api/reel/job/${l.jobId}/pause`, { method: 'POST', body: { paused } })
  l.paused = paused
  firstSeen.delete(id) // the pace is measured again from the resume
}

/** Renders stopped by Cancel: their step goes back to to-do rather than done or failed. */
const cancelled = new Set<KitKind>()
/** Kills the render (pieces already cut stay on disk); the chain pauses so it does not start it again. */
async function cancelRender(id: StepId) {
  const l = liveFor(id)
  if (!l?.jobId) return
  cancelled.add(RENDER_KIND[id]!)
  if (active.value) pause()
  await $fetch(`/api/reel/job/${l.jobId}/cancel`, { method: 'POST' })
  firstSeen.delete(id)
}

async function renderWith(which: 'youtube' | 'highlights') {
  const kind = which === 'youtube' ? 'match' : 'highlights'
  // Already rendering (started in its tool, or before a reload): follow that one.
  if (!pendingRender(matchId, kind)) {
    mounted.value = which
    try {
      const ready = await waitFor(() => !!tool.value?.ready, 500, {
        ms: 120_000,
        message: which === 'highlights' ? 'Nothing to render: no starred rally?' : 'The YouTube edit could not be built',
      }).catch((e: Error) => {
        throw tool.value?.why ? new Error(`${e.message}: ${tool.value.why}`) : e
      })
      if (!ready) return false
      await tool.value!.run(state.value.height)
    }
    finally {
      mounted.value = null
    }
  }
  // Done once the ledger has saved the edit map and filled the upload folder.
  // Not cut short by Pause: a render keeps going on the server, so the step follows it to the end.
  while (pendingRender(matchId, kind) || live[kind].value?.state === 'finishing') await nap(1000)
  if (cancelled.delete(kind)) return false
  if (live[kind].value?.state === 'error') throw new Error(live[kind].value!.message)
  loadKits()
}

const kits = ref<Record<KitKind, RenderNote | null>>({ match: null, highlights: null, shorts: null })
function loadKits() {
  kits.value = { match: readKit(matchId, 'match'), highlights: readKit(matchId, 'highlights'), shorts: readKit(matchId, 'shorts') }
}

/** One channel import serves every upload step polling at the same time. */
let importing: Promise<unknown> | null = null
let importedAt = 0
function importChannel() {
  if (!importing || Date.now() - importedAt > 20_000) {
    importedAt = Date.now()
    importing = $fetch<unknown>('/api/youtube/import' as string, { method: 'POST' })
  }
  return importing
}

/** Done once the video is on the channel (found by its title) and linked to this raw. */
async function uploaded(kind: KitKind) {
  // Uploaded from here: the video id is known, and it comes in even while YouTube keeps it private.
  const note = await readNote(kind)
  if (note.videoId) {
    const result = await $fetch<{ failed?: string[] }>('/api/youtube/import' as string, { method: 'POST', body: { include: [note.videoId] } })
    if (result.failed?.includes(note.videoId)) throw new Error('YouTube could not process the upload: delete it in Studio, redo the render and upload again')
  }
  else await importChannel()
  const kit = kits.value[kind]
  if (kit || note.videoId) {
    // This render's video, by its id or its title: another video of the same kind linked earlier does not count.
    const query = client.from('matches').select('id, source_match_id, video_kind').neq('id', matchId).limit(1)
    // By title only a video put up after this render: a same-titled one linked
    // earlier (same pair, same day) is not it.
    const { data } = await (note.videoId ? query.eq('youtube_video_id', note.videoId) : query.eq('youtube_title', kit!.title.trim()).gte('youtube_published_at', new Date(kit!.at - 60_000).toISOString()))
    const row = data?.[0]
    if (!row) return false
    // The kind too: a title is free ("Interclub Talence x Chartrons | Doubles Hommes" says nothing of a Short).
    if (row.source_match_id !== matchId || row.video_kind !== kind) await client.from('matches').update({ source_match_id: matchId, video_kind: kind }).eq('id', row.id)
  }
  await refreshLinked()
  if (!onChannel(kind)) return false
  refreshNuxtData('admin-match-nav')
  return true
}

// ── What is already true ────────────────────────────────────────────────────

/**
 * A step is done when its result exists, whether or not the chain ran it: the
 * source on disk, the match tagged, a render newer than the step's last redo,
 * the video on the channel under the render's title. Read all the time, so a
 * render made in a tool while the chain is paused moves the dock on.
 */
const renderedSince = (kind: KitKind, id: StepId) => !pendingRender(matchId, kind) && !!kits.value[kind] && kits.value[kind]!.at > (step(id).since ?? 0)
const onChannel = (kind: KitKind) => {
  const v = linkedOf(kind)
  if (!v) return false
  if (notes.value[kind]?.videoId) return v.youtube_video_id === notes.value[kind]!.videoId
  const kit = kits.value[kind]
  return !!kit && v.youtube_title?.trim() === kit.title.trim() && !!v.youtube_published_at && Date.parse(v.youtube_published_at) >= kit.at - 60_000
}
const FACT: Record<StepId, () => boolean> = {
  'download': () => source.cached.value,
  'tag': () => match.value?.tagging_status === 'tagged',
  'yt-render': () => renderedSince('match', 'yt-render'),
  'hl-render': () => renderedSince('highlights', 'hl-render'),
  'sh-make': () => renderedSince('shorts', 'sh-make'),
  'yt-upload': () => onChannel('match'),
  'hl-upload': () => onChannel('highlights'),
  'sh-upload': () => onChannel('shorts'),
}

function syncFacts() {
  for (const s of STEPS) {
    const st = step(s.id)
    // Deleted on YouTube (the import drops its row): the upload is to do again, and
    // the render too once it was cleaned up. Not while the linked list is unknown.
    if (s.upload && st.status === 'done' && Array.isArray(linkedVideos.value) && !linkedOf(s.upload)) {
      // The render stays on disk to upload again; checkRendersOnDisk sends it back if it went.
      set(s.id, { status: 'todo' })
      continue
    }
    if (st.status !== 'todo' && st.status !== 'error') continue
    if (!FACT[s.id]()) continue
    set(s.id, { status: 'done', since: st.since })
  }
}

const STEPS: Step[] = [
  {
    id: 'download',
    label: 'Download',
    after: [],
    async run() {
      await source.fetchSource(state.value.height)
      if (source.error.value) throw new Error(source.error.value)
    },
  },
  {
    id: 'tag',
    label: 'Tag',
    human: true,
    after: [],
    run: () => waitFor(async () => {
      await refreshMatch()
      return match.value?.tagging_status === 'tagged'
    }, 5000),
  },
  { id: 'yt-render', label: 'Render', exclusive: true, after: ['download', 'tag'], run: () => renderWith('youtube') },
  { id: 'yt-upload', label: 'Upload', upload: 'match', after: ['yt-render'], run: () => autoUpload('match') },
  { id: 'hl-render', label: 'Render', exclusive: true, after: ['download', 'tag'], run: () => renderWith('highlights') },
  { id: 'hl-upload', label: 'Upload', upload: 'highlights', after: ['hl-render', 'yt-upload'], run: () => autoUpload('highlights') },
  {
    id: 'sh-make',
    label: 'Pick & render',
    human: true,
    after: ['download', 'tag'],
    run: () => waitFor(() => {
      loadKits()
      return (kits.value.shorts?.at ?? 0) > (step('sh-make').since ?? 0)
    }, 3000),
  },
  // The Short goes up as soon as it is made; the highlights only once the full video is up.
  { id: 'sh-upload', label: 'Upload', upload: 'shorts', after: ['sh-make'], run: () => autoUpload('shorts') },
]
const byId = Object.fromEntries(STEPS.map(s => [s.id, s])) as Record<StepId, Step>
const ready = (s: Step) => s.after.every(d => step(d).status === 'done' || skipped(d))

const errorText = (cause: unknown) => (cause as { data?: { statusMessage?: string } })?.data?.statusMessage ?? (cause instanceof Error ? cause.message : String(cause))

async function launch(s: Step) {
  set(s.id, { status: s.human ? 'waiting' : 'running', since: step(s.id).since ?? Date.now() })
  if (s.human) notify(`Your turn: ${DOCK_OF[s.id].label} · ${s.label}`)
  try {
    // One render at a time across every match on screen and every tab.
    const result = s.exclusive && navigator.locks ? await navigator.locks.request('ust-render', () => s.run()) : await s.run()
    set(s.id, result === false ? { ...step(s.id), status: 'todo' } : { status: 'done', since: step(s.id).since })
  }
  catch (cause) {
    // Stopped with Cancel (the tool can see the job fail before the ledger does): to do, not failed.
    if (errorText(cause) === 'Cancelled') {
      if (RENDER_KIND[s.id]) cancelled.delete(RENDER_KIND[s.id]!)
      set(s.id, { status: 'todo', since: step(s.id).since })
      return
    }
    set(s.id, { status: 'error', message: errorText(cause) })
    notify(`${DOCK_OF[s.id].label} · ${s.label} failed: ${errorText(cause)}`)
  }
}

/** Starts every step whose inputs are done (one render at a time), until nothing is left to start. */
async function start() {
  if (active.value) return
  if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission()
  active.value = true
  pauseAsked.value = false
  const running = new Map<StepId, Promise<void>>()
  try {
    while (true) {
      if (!pauseAsked.value) {
        for (const s of STEPS) {
          if (running.has(s.id) || step(s.id).status !== 'todo' || !ready(s) || skipped(s.id)) continue
          if (s.exclusive && [...running.keys()].some(id => byId[id].exclusive)) continue
          running.set(s.id, launch(s).finally(() => running.delete(s.id)))
        }
      }
      if (!running.size) break
      await Promise.race(running.values())
    }
    if (allDone.value) notify('Pipeline done: every video is up and linked.')
  }
  finally {
    active.value = false
    pauseAsked.value = false
  }
}

/** One video's render (the raw downloaded first if needed), or the download alone, without starting the rest of the chain. */
async function renderOnly(id: StepId) {
  if (active.value) return
  active.value = true
  pauseAsked.value = false
  try {
    if (step(id).status === 'done') redo(id)
    if (step('download').status !== 'done') await launch(byId.download)
    if (id !== 'download' && step('download').status === 'done' && !pauseAsked.value) await launch(byId[id])
  }
  finally {
    active.value = false
    pauseAsked.value = false
  }
}

function pause() {
  pauseAsked.value = true
  wakeAll()
}

/** Back to to-do; the next Start runs it again. */
function redo(id: StepId) {
  // Stamped: a render older than the redo no longer counts as this step done.
  set(id, { status: 'todo', since: Date.now() })
}

onMounted(() => {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (saved) {
      // Nothing runs after a reload: a step caught mid-way starts over.
      for (const s of Object.values(saved.steps ?? {}) as StepState[]) {
        if (s.status === 'running' || s.status === 'waiting' || (s.status === 'error' && s.message === 'Cancelled')) s.status = 'todo'
      }
      state.value = saved
    }
  }
  catch {}
  loadKits()
  syncFacts()
  // Renders land in localStorage from any page or tab; the DB moves when Tim tags or links.
  let ticks = 0
  took.value = JSON.parse(localStorage.getItem(TOOK_KEY) ?? '{}')
  const timer = setInterval(async () => {
    loadKits()
    syncFacts()
    trackPace()
    // Uploads are looked for every minute even while the chain is paused: they are Tim's to do whenever.
    if (++ticks % 20) return
    await checkRendersOnDisk()
    if (active.value) return
    for (const s of STEPS) {
      const st = step(s.id)
      if (!s.upload || (st.status !== 'todo' && st.status !== 'error')) continue
      // A failed look (expired session, dev server restarting) is retried every
      // minute rather than left on the dock; with no render to look for, there is
      // nothing to have failed.
      if (!ready(s) || !kits.value[s.upload]) {
        if (st.status === 'error') set(s.id, { status: 'todo', since: st.since })
        continue
      }
      try {
        if (await uploaded(s.upload)) set(s.id, { status: 'done', since: st.since })
        else if (st.status === 'error') set(s.id, { status: 'todo', since: st.since })
      }
      catch (cause) {
        set(s.id, { status: 'error', message: errorText(cause) })
      }
    }
  }, 3000)
  const onFocus = () => Promise.all([refreshMatch(), refreshLinked(), refreshCaps()]).then(syncFacts)
  window.addEventListener('focus', onFocus)
  onBeforeUnmount(() => {
    clearInterval(timer)
    window.removeEventListener('focus', onFocus)
  })
})
watch(state, () => localStorage.setItem(STORAGE_KEY, JSON.stringify(state.value)), { deep: true })

// ── Telling Tim ─────────────────────────────────────────────────────────────

function notify(body: string) {
  if ('Notification' in window && Notification.permission === 'granted') new Notification('Badminton Records', { body })
  try {
    const ctx = new AudioContext()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.frequency.value = 880
    gain.gain.setValueAtTime(0.15, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4)
    osc.connect(gain).connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.4)
  }
  catch {}
}

const counted = computed(() => STEPS.filter(s => !skipped(s.id)))
const allDone = computed(() => counted.value.every(s => step(s.id).status === 'done'))
const started = computed(() => STEPS.some(s => step(s.id).status !== 'todo'))
const doneCount = computed(() => counted.value.filter(s => step(s.id).status === 'done').length)
const turns = computed(() => STEPS.filter(s => step(s.id).status === 'waiting').length)

// Critical: the hidden tool sets its own title while it renders. A session sets its own.
if (!props.compact) useHead({ title: computed(() => `${turns.value ? '● ' : active.value ? '▶ ' : ''}Pipeline`) }, { tagPriority: 'critical' })

// ── Docks ───────────────────────────────────────────────────────────────────

const DOCKS = [
  { id: 'raw', label: 'Raw', icon: Film, steps: ['download', 'tag'] as StepId[], kind: null, tool: { path: '/tag', label: 'Tagger' } },
  { id: 'match', label: 'YouTube', icon: Clapperboard, steps: ['yt-render', 'yt-upload'] as StepId[], kind: 'match' as const, tool: { path: '/publish', label: 'YouTube tool' } },
  { id: 'highlights', label: 'Highlights', icon: Sparkles, steps: ['hl-render', 'hl-upload'] as StepId[], kind: 'highlights' as const, tool: { path: '/highlights', label: 'Highlights tool' } },
  { id: 'shorts', label: 'Shorts', icon: Smartphone, steps: ['sh-make', 'sh-upload'] as StepId[], kind: 'shorts' as const, tool: { path: '/shorts', label: 'Shorts tool' } },
]
type Dock = typeof DOCKS[number]
const DOCK_OF = Object.fromEntries(DOCKS.flatMap(d => d.steps.map(id => [id, d]))) as Record<StepId, Dock>

const STEP_ICON: Record<StepId, typeof Tag> = {
  'download': Download,
  'tag': Tag,
  'yt-render': Clapperboard,
  'hl-render': Sparkles,
  'sh-make': Smartphone,
  'yt-upload': Upload,
  'hl-upload': Upload,
  'sh-upload': Upload,
}

/** Where a waiting step sends Tim. */
const OPEN: Partial<Record<StepId, { to: string, label: string }>> = {
  'tag': { to: `/admin/matches/${matchId}/tag`, label: 'Tagger' },
  'sh-make': { to: `/admin/matches/${matchId}/shorts`, label: 'Shorts tool' },
}

/** The video on YouTube, once this card's is up. */
function youtubeUrl(d: Dock) {
  const id = d.kind ? linkedOf(d.kind)?.youtube_video_id : match.value?.youtube_video_id
  return id ? `https://www.youtube.com/watch?v=${id}` : null
}

function picture(d: Dock) {
  if (!d.kind) return { src: match.value?.youtube_thumbnail_url ?? null, to: `/admin/matches/${matchId}` }
  const v = linkedOf(d.kind)
  // On YouTube: its thumbnail; else drawn from the setup at full resolution, as it will go up.
  return { src: v?.youtube_thumbnail_url ?? previews.value[d.kind] ?? null, to: v ? `/admin/matches/${v.id}` : null }
}

// ── Thumbnails from the setup, before anything is rendered ──────────────────

/** The match as the tools read it: players, type, event, for the thumbnails' bands and template. */
const { data: setup, refresh: refreshSetup } = useAsyncData(`pipeline-setup-${matchId}`, async () => {
  const [m, participants] = await Promise.all([
    client.from('matches').select('*, match_types(slug, label)').eq('id', matchId).maybeSingle(),
    client.from('match_players').select('slot, player_id, players(*)').eq('match_id', matchId),
  ])
  return { match: m.data, participants: participants.data ?? [] }
}, { lazy: true })
watch(setup, () => drawPreviews())

/** What each tool would draw now: the YouTube tool from the saved settings, the clip tools from their projects in this browser. */
function thumbSpecs(): Partial<Record<KitKind, ThumbnailSpec>> {
  const m = setup.value?.match
  if (!m) return {}
  const info = matchInfoFrom(m, setup.value!.participants)
  const family = familyOf(info)
  const defaults = defaultThumbnailLines(info, family.id)
  const clipLines = (orientation: 'landscape' | 'portrait') => {
    let thumb = emptyProject().thumbnail
    try {
      thumb = JSON.parse(localStorage.getItem(`ust-reel-project-v1:${matchId}:${orientation}`) ?? 'null')?.thumbnail ?? thumb
    }
    catch {}
    return [0, 1].filter(i => thumb.show[i]).map(i => (thumb.lines[i] ?? defaults[i]!).toUpperCase()).filter(Boolean)
  }
  return {
    match: { template: family.template, lines: thumbnailLines(info, readSettings(m.publish_settings)), colour: family.colour },
    highlights: { template: family.template, lines: clipLines('landscape'), colour: family.colour, highlights: 'HIGHLIGHTS' },
    shorts: { template: family.template, lines: clipLines('portrait'), colour: family.colour, vertical: true, tag: family.label.toUpperCase() },
  }
}

const previews = ref<Partial<Record<KitKind, string>>>({})
let drawn = ''
async function drawPreviews() {
  const specs = thumbSpecs()
  const key = JSON.stringify(specs)
  if (key === drawn) return
  drawn = key
  const next: Partial<Record<KitKind, string>> = {}
  for (const [kind, spec] of Object.entries(specs) as [KitKind, ThumbnailSpec][]) {
    next[kind] = await thumbnailFiles(spec).then(f => URL.createObjectURL(f.jpeg), () => undefined)
  }
  Object.values(previews.value).forEach(u => u && URL.revokeObjectURL(u))
  previews.value = next
}
onMounted(() => {
  drawPreviews()
  // Setup edited in another tab: redraw when coming back.
  const onFocus = () => refreshSetup().then(drawPreviews)
  window.addEventListener('focus', onFocus)
  onBeforeUnmount(() => window.removeEventListener('focus', onFocus))
})

/** One word for the dock's corner. */
function dockState(d: Dock): { text: string, tone: 'turn' | 'live' | 'done' | 'error' | 'idle' } {
  if (d.kind && !included(d.kind) && !linkedOf(d.kind)) return { text: 'Left out', tone: 'idle' }
  const states = d.steps.map(step)
  if (states.some(s => s.status === 'error')) return { text: 'Failed', tone: 'error' }
  const rendering = d.steps.find(id => liveFor(id) && liveFor(id)!.state !== 'error')
  if (rendering) return { text: `${Math.round(progressOf(rendering) * 100)}%`, tone: 'live' }
  if (states.some(s => s.status === 'waiting')) return { text: 'Your turn', tone: 'turn' }
  const run = d.steps.find(id => step(id).status === 'running')
  if (run) return { text: `${Math.round(progressOf(run) * 100)}%`, tone: 'live' }
  if (states.every(s => s.status === 'done')) return { text: d.kind ? 'On YouTube' : 'Ready', tone: 'done' }
  if (d.kind && linkedOf(d.kind)) return { text: 'On YouTube', tone: 'done' }
  return { text: d.steps.some(id => ready(byId[id])) ? 'Next' : 'Waits for raw', tone: 'idle' }
}

function progressOf(id: StepId) {
  const st = step(id).status
  // A render running now (even of a step done before) shows its own bar.
  const l = liveFor(id)
  if (l && l.state !== 'error') return l.progress ?? 0
  if (st === 'done') return 1
  if (st !== 'running') return 0
  if (id === 'download') return source.progress.value ?? 0
  const up = byId[id].upload ? uploads.value[byId[id].upload!] : null
  if (up?.state === 'running') return up.progress
  return tool.value?.progress ?? 0
}

function detailOf(id: StepId) {
  const st = step(id)
  if (liveFor(id)?.paused) return `Paused · ${liveFor(id)!.message}`
  const s = byId[id]
  switch (st.status) {
    case 'error': return st.message ?? 'Failed'
    case 'done': return liveFor(id) && liveFor(id)!.state !== 'error' ? (liveFor(id)!.message || 'Rendering') : s.upload ? 'Linked' : id === 'download' ? 'On disk' : 'Done'
    case 'running': return id === 'download' ? (source.message.value || 'Downloading') : liveFor(id)?.message || (tool.value?.ready ? 'Rendering' : 'Preparing')
    case 'waiting': return s.upload ? 'Checked every minute' : id === 'tag' ? 'Mark it tagged when done' : liveFor(id)?.state === 'error' ? liveFor(id)!.message : liveFor(id) ? (liveFor(id)!.message || 'Rendering') : 'Render it in the tool'
    default: return ready(s) ? (s.upload ? 'Uploads when the chain runs, or upload it now' : s.human ? 'Needs you' : 'Queued') : ''
  }
}

const copied = ref<string | null>(null)
async function copy(text: string, what: string) {
  await navigator.clipboard.writeText(text)
  copied.value = what
  setTimeout(() => (copied.value = null), 1500)
}

// Delete the downloaded source: two clicks, the second within 4 s.
const confirmDelete = ref(false)
let confirmTimer: ReturnType<typeof setTimeout> | null = null
async function deleteSource() {
  if (!confirmDelete.value) {
    confirmDelete.value = true
    confirmTimer = setTimeout(() => (confirmDelete.value = false), 4000)
    return
  }
  if (confirmTimer) clearTimeout(confirmTimer)
  confirmDelete.value = false
  await source.forget()
  // Renders need it again: the next Start downloads it.
  set('download', { status: 'todo', since: Date.now() })
}

// Every local file of the match (raw, renders, upload folders), by hand once
// the pipeline is finished. Listed on hover; two clicks, the second within 4 s.
const localFiles = ref<{ name: string, bytes: number }[] | null>(null)
const localTotal = computed(() => (localFiles.value ?? []).reduce((n, f) => n + f.bytes, 0))
const confirmClear = ref(false)
const clearing = ref(false)
const gb = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`
const filesUrl = () => `/api/pipeline/${matchId}/files?video=${encodeURIComponent(match.value?.youtube_video_id ?? '')}`
async function listLocalFiles() {
  localFiles.value = (await $fetch<{ files: { name: string, bytes: number }[] }>(filesUrl()).catch(() => ({ files: [] }))).files
}
let clearTimer: ReturnType<typeof setTimeout> | null = null
async function clearLocalFiles() {
  if (!confirmClear.value) {
    confirmClear.value = true
    clearTimer = setTimeout(() => (confirmClear.value = false), 4000)
    return
  }
  if (clearTimer) clearTimeout(clearTimer)
  confirmClear.value = false
  await wipeLocal()
}
/** The deletion itself, also run by the session screen's Delete all. */
async function wipeLocal() {
  clearing.value = true
  try {
    await $fetch(filesUrl(), { method: 'DELETE' })
    await source.forget().catch(() => {})
    await checkRendersOnDisk()
  }
  finally {
    clearing.value = false
    await listLocalFiles()
  }
}

// ── Upload to YouTube ───────────────────────────────────────────────────────

/**
 * A render marked done whose file is no longer in its upload folder (cleaned
 * up, deleted by hand) is to do again rather than an upload that cannot start.
 */
async function checkRendersOnDisk() {
  // The raw too: deleted by a cleanup or by hand, the next render downloads it again.
  if (step('download').status === 'done' && !source.cached.value && !source.downloading.value) set('download', { status: 'todo', since: Date.now() })
  for (const s of STEPS) {
    const render = s.upload && s.after[0]!
    if (!render || step(render).status !== 'done' || step(s.id).status === 'done' || step(s.id).status === 'running' || pendingRender(matchId, s.upload!)) continue
    const note = await readNote(s.upload!)
    if (!note.video && !note.videoId && !note.uploadJob) set(render, { status: 'todo', since: Date.now() })
  }
}

/** The folder's note on the server: the upload in flight, the video id once up. */
interface UploadNote { uploadJob: string | null, videoId: string | null, video?: boolean, studio?: string | null }

// ── Studio (end screen, card): set by the upload job, redone from here ──────
const studioBusy = ref<Partial<Record<KitKind, boolean>>>({})
async function redoStudio(kind: KitKind) {
  studioBusy.value = { ...studioBusy.value, [kind]: true }
  try {
    // The linked videos' ids: a video put up by hand has no upload note.
    const body = { videoId: linkedOf(kind)?.youtube_video_id, matchVideoId: linkedOf('match')?.youtube_video_id }
    const { job } = await $fetch<{ job: { id: string } }>(`/api/pipeline/${matchId}/${kind}/studio`, { method: 'POST', body })
    while ((await $fetch<{ state: string }>(`/api/reel/job/${job.id}`)).state === 'running') await new Promise(r => setTimeout(r, 2000))
  }
  catch (cause) {
    notes.value = { ...notes.value, [kind]: { ...notes.value[kind]!, studio: errorText(cause) } }
    return
  }
  finally {
    studioBusy.value = { ...studioBusy.value, [kind]: false }
  }
  await readNote(kind)
}
const studioSignIn = () => $fetch('/api/studio/sign-in', { method: 'POST' })
onMounted(() => Promise.all((['match', 'highlights'] as const).map(readNote)))
const notes = ref<Partial<Record<KitKind, UploadNote>>>({})

/** Re-reads the channel now: new uploads come in, deleted ones go, and the steps follow. */
const pulling = ref(false)
const pullNote = ref<string | null>(null)
async function pullFromYouTube() {
  pulling.value = true
  pullNote.value = null
  try {
    const include = Object.values(notes.value).map(n => n?.videoId).filter((id): id is string => Boolean(id))
    const res = await $fetch<{ imported: number, refreshed: number, removed: number }>('/api/youtube/import' as string, { method: 'POST', body: { include } })
    await Promise.all([refreshMatch(), refreshLinked()])
    loadKits()
    syncFacts()
    refreshNuxtData('admin-match-nav')
    const parts = [res.imported && `${res.imported} new`, res.removed && `${res.removed} removed`, res.refreshed && `${res.refreshed} updated`].filter(Boolean)
    pullNote.value = parts.length ? parts.join(' · ') : 'Up to date'
  }
  catch (cause) {
    pullNote.value = errorText(cause)
  }
  finally {
    pulling.value = false
  }
}
async function readNote(kind: KitKind): Promise<UploadNote> {
  const note = await $fetch<UploadNote>(`/api/pipeline/${matchId}/${kind}`).catch(() => ({ uploadJob: null, videoId: null }))
  notes.value = { ...notes.value, [kind]: note }
  return note
}

interface UploadForm { open: boolean, title: string, description: string, privacy: 'public' | 'unlisted' | 'private', madeForKids: boolean | null }
const forms = ref<Partial<Record<KitKind, UploadForm>>>({})
const uploads = ref<Partial<Record<KitKind, { state: 'running' | 'done' | 'error', progress: number, message: string }>>>({})

/** Tim fills the form: everything YouTube gets is his to change before it goes. */
/** The render's text; a clip's points at the edited match, which goes up first. */
function uploadDescription(kind: KitKind) {
  const kit = kits.value[kind]!
  const edited = linkedOf('match')?.youtube_video_id
  return kind !== 'match' && edited ? linkFullMatch(kit.description, edited) : kit.description
}

function openForm(kind: KitKind) {
  const kit = kits.value[kind]!
  forms.value = { ...forms.value, [kind]: { open: true, title: kit.title.slice(0, 100), description: uploadDescription(kind), privacy: 'public', madeForKids: null } }
}

/**
 * The chain uploads on its own once the render is done (Tim started the chain):
 * the render's title and text, public, not made for kids. An upload already
 * running is followed, one already up is only linked.
 */
async function autoUpload(kind: KitKind) {
  const note = await readNote(kind)
  if (!note.videoId) {
    const alive = note.uploadJob && await $fetch<{ state: string }>(`/api/reel/job/${note.uploadJob}`).then(j => j.state === 'running', () => false)
    let jobId = alive ? note.uploadJob! : null
    const send = async () => {
      if (!jobId) {
        const kit = kits.value[kind]
        if (!kit) throw new Error('Nothing rendered to upload')
        const { job } = await $fetch<{ job: { id: string } }>(`/api/pipeline/${matchId}/${kind}/upload`, {
          method: 'POST',
          body: { title: kit.title.slice(0, 100), description: uploadDescription(kind), privacy: 'public', madeForKids: false },
        })
        jobId = job.id
      }
      await followUpload(kind, jobId)
    }
    // One upload at a time across every match and tab, alongside the renders.
    if (navigator.locks && !jobId) {
      uploads.value = { ...uploads.value, [kind]: { state: 'running', progress: 0, message: 'Waiting for the upload before it' } }
      await navigator.locks.request('ust-upload', send)
    }
    else await send()
    if (uploads.value[kind]?.state === 'error') throw new Error(uploads.value[kind]!.message)
  }
  return waitFor(() => uploaded(kind), 60_000)
}
const formValid = (f?: UploadForm) => !!f && f.title.trim().length > 0 && f.title.length <= 100 && f.description.length <= 5000 && f.madeForKids !== null && !/[<>]/.test(f.title + f.description)

async function followUpload(kind: KitKind, jobId: string) {
  uploads.value = { ...uploads.value, [kind]: { state: 'running', progress: 0, message: 'Starting the upload' } }
  while (true) {
    const job = await $fetch<{ state: string, progress: number | null, message: string, error: string | null, result: { thumbnail?: string | null } | null }>(`/api/reel/job/${jobId}`).catch(() => null)
    if (!job) {
      uploads.value = { ...uploads.value, [kind]: { state: 'error', progress: 0, message: 'The server restarted during the upload' } }
      return
    }
    if (job.state === 'running') {
      uploads.value = { ...uploads.value, [kind]: { state: 'running', progress: job.progress ?? 0, message: job.message } }
      await new Promise(r => setTimeout(r, 1500))
      continue
    }
    if (job.state === 'error') {
      uploads.value = { ...uploads.value, [kind]: { state: 'error', progress: 0, message: job.error ?? 'The upload failed' } }
      return
    }
    const thumb = job.result?.thumbnail
    uploads.value = { ...uploads.value, [kind]: { state: 'done', progress: 1, message: thumb ? `Uploaded; thumbnail refused: ${thumb}` : 'Uploaded, linking it' } }
    // Link it now rather than at the next minute's check.
    const id = STEPS.find(s => s.upload === kind)!.id
    try {
      if (await uploaded(kind)) set(id, { status: 'done', since: step(id).since })
    }
    catch (cause) {
      set(id, { status: 'error', message: errorText(cause) })
    }
    wakeAll()
    return
  }
}

async function startUpload(kind: KitKind) {
  const f = forms.value[kind]
  if (!formValid(f)) return
  try {
    const { job } = await $fetch<{ job: { id: string } }>(`/api/pipeline/${matchId}/${kind}/upload`, {
      method: 'POST',
      body: { title: f!.title, description: f!.description, privacy: f!.privacy, madeForKids: f!.madeForKids },
    })
    forms.value = { ...forms.value, [kind]: { ...f!, open: false } }
    followUpload(kind, job.id)
  }
  catch (cause) {
    uploads.value = { ...uploads.value, [kind]: { state: 'error', progress: 0, message: errorText(cause) } }
  }
}

// An upload started before a reload: follow it again.
onMounted(async () => {
  for (const kind of ['match', 'highlights', 'shorts'] as const) {
    if (!readKit(matchId, kind)) continue
    const note = await readNote(kind)
    if (note.uploadJob && !note.videoId) followUpload(kind, note.uploadJob)
  }
})

const PRIVACY = [
  { id: 'public', label: 'Public' },
  { id: 'unlisted', label: 'Unlisted' },
  { id: 'private', label: 'Private' },
] as const

const folderError = ref<Partial<Record<KitKind, string>>>({})
async function openFolder(kind: KitKind) {
  folderError.value = { ...folderError.value, [kind]: undefined }
  try {
    await $fetch(`/api/pipeline/${matchId}/${kind}/open`, { method: 'POST' })
  }
  catch (cause) {
    folderError.value = { ...folderError.value, [kind]: errorText(cause) }
  }
}

const api = { start, pause, wipeLocal, listLocalFiles, localFiles, title: computed(() => match.value?.youtube_title || match.value?.title || ''), active, allDone, turns, doneCount, total: computed(() => counted.value.length), height: computed({ get: () => state.value.height, set: (h: Height) => (state.value.height = h) }) }
defineExpose(api)
// For the session screen: after hydration its template ref only reaches the
// bare props, so the chain hands its API over once mounted.
const emit = defineEmits<{ ready: [api: typeof api] }>()
onMounted(() => emit('ready', api))

// ── Layout: the rail, and the lane folding on a session screen ─────────────

/** Folded or not, per match on this machine; unset, a finished match starts folded. */
const OPEN_KEY = `ust-pipeline-open:${matchId}`
const open = ref(true)
onMounted(() => {
  const saved = localStorage.getItem(OPEN_KEY)
  open.value = saved === null ? !allDone.value : saved === '1'
})
function setOpen(value: boolean) {
  open.value = value
  localStorage.setItem(OPEN_KEY, value ? '1' : '0')
}
const expanded = computed(() => !props.compact || open.value)
/** On a session screen the whole head folds and unfolds; its buttons and links keep their own job. */
function onHead(event: MouseEvent) {
  if (!props.compact || (event.target as HTMLElement).closest('a, button, input, select, label, [role=tooltip]')) return
  setOpen(!open.value)
}

const dockEls = new Map<string, HTMLElement>()
/** A rail group opens the lane and brings its card into view. */
function focusDock(id: string) {
  if (props.compact) setOpen(true)
  nextTick(() => dockEls.get(id)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
}

/** The step waiting on Tim that has somewhere to send him. */
const yourTurn = computed(() => STEPS.find(s => step(s.id).status === 'waiting' && OPEN[s.id] && !liveFor(s.id)) ?? null)

const summary = computed(() => [
  `${doneCount.value} of ${counted.value.length} steps`,
  turns.value && `${turns.value} need${turns.value > 1 ? '' : 's'} you`,
  overallLeft.value && `~${formatTimeLeft(overallLeft.value.ms)}${overallLeft.value.partial ? '+' : ''} left`,
].filter(Boolean).join(' · '))

type NodeTone = 'done' | 'turn' | 'live' | 'error' | 'ready' | 'blocked' | 'off'
function nodeTone(id: StepId): NodeTone {
  if (skipped(id)) return 'off'
  const st = step(id).status
  if (st === 'error') return 'error'
  if (st === 'waiting') return 'turn'
  if (st === 'running' || (liveFor(id) && liveFor(id)!.state !== 'error')) return 'live'
  if (st === 'done') return 'done'
  return ready(byId[id]) ? 'ready' : 'blocked'
}
const NODE: Record<NodeTone, string> = {
  done: 'bg-accent/15 text-accent/90',
  turn: 'bg-accent text-white shadow-[var(--ui-glow-strong)]',
  live: 'bg-accent-soft text-accent ring-1 ring-inset ring-accent/40',
  error: 'border border-accent text-accent',
  ready: 'border border-line-strong text-ink-muted',
  blocked: 'border border-dashed border-line text-ink-subtle/60',
  off: 'border border-line text-ink-subtle/40 line-through',
}
const NODE_LABEL: Record<StepId, string> = {
  'download': 'Download', 'tag': 'Tag', 'yt-render': 'Render', 'yt-upload': 'Upload',
  'hl-render': 'Render', 'hl-upload': 'Upload', 'sh-make': 'Pick & render', 'sh-upload': 'Upload',
}
const nodeTitle = (id: StepId) => `${DOCK_OF[id].label} · ${byId[id].label}${detailOf(id) ? `: ${detailOf(id)}` : ''}`

const TONE = {
  turn: 'bg-accent text-white',
  live: 'bg-accent-soft text-accent',
  done: 'bg-accent/15 text-accent',
  error: 'bg-accent text-white',
  idle: 'bg-bg-deep text-ink-subtle',
} as const
</script>


<template>
  <div v-if="match">
    <!-- Own page: the tool header, then the rail as an overview strip. -->
    <template v-if="!compact">
      <AdminToolHeader :icon="Workflow" :title="match.youtube_title || match.title" :subtitle="`Pipeline · ${summary}`">
        <template #actions>
          <span v-if="pullNote" class="text-xs text-ink-subtle" role="status">{{ pullNote }}</span>
          <div class="group relative" @mouseenter="listLocalFiles" @focusin="listLocalFiles">
            <button type="button" class="btn btn-sm" :class="confirmClear ? 'btn-primary' : 'btn-ghost'" :disabled="active || clearing" @click="clearLocalFiles">
              <component :is="clearing ? LoaderCircle : Trash2" :size="14" :class="clearing ? 'animate-spin' : ''" aria-hidden="true" />
              {{ confirmClear ? 'Click again to delete' : 'Delete local files' }}
            </button>
            <div class="pointer-events-none absolute right-0 top-full z-30 mt-2 hidden w-max max-w-md rounded-xl p-3 text-xs glass-menu group-hover:block group-focus-within:block" role="tooltip">
              <p v-if="!localFiles" class="text-ink-subtle">Listing…</p>
              <p v-else-if="!localFiles.length" class="text-ink-subtle">Nothing on this machine for this match.</p>
              <template v-else>
                <p class="mb-1.5 text-ink-muted">Deletes from this machine ({{ gb(localTotal) }}), not from YouTube:</p>
                <ul class="flex flex-col gap-0.5">
                  <li v-for="f in localFiles" :key="f.name" class="flex justify-between gap-4">
                    <span class="truncate font-mono">{{ f.name }}</span><span class="shrink-0 tabular-nums text-ink-subtle">{{ gb(f.bytes) }}</span>
                  </li>
                </ul>
              </template>
            </div>
          </div>
          <button type="button" class="btn btn-sm btn-ghost" :disabled="pulling" @click="pullFromYouTube">
            <RefreshCw :size="14" :class="pulling ? 'animate-spin' : ''" aria-hidden="true" /> {{ pulling ? 'Pulling…' : 'Pull from YouTube' }}
          </button>
          <label class="flex items-center gap-2">
            <span class="text-[0.6875rem] text-ink-subtle">Quality</span>
            <select v-model.number="state.height" class="field !min-h-8 !py-1 text-sm" :disabled="active">
              <option v-for="h in HEIGHTS" :key="h" :value="h">{{ h === 2160 ? '4K' : `${h}p` }}</option>
            </select>
          </label>
          <NuxtLink v-if="yourTurn" :to="OPEN[yourTurn.id]!.to" class="btn btn-sm btn-primary">
            <BellRing :size="14" aria-hidden="true" /> {{ OPEN[yourTurn.id]!.label }}
          </NuxtLink>
          <button v-if="!active" type="button" class="btn btn-sm" :class="yourTurn ? 'btn-ghost' : 'btn-primary'" :disabled="allDone || !match.youtube_video_id" @click="start">
            <Play :size="14" aria-hidden="true" /> {{ allDone ? 'All done' : started ? 'Resume' : 'Start' }}
          </button>
          <button v-else type="button" class="btn btn-sm btn-ghost" :disabled="pauseAsked" @click="pause">
            <Pause :size="14" aria-hidden="true" /> {{ pauseAsked ? 'Pausing after the render…' : 'Pause' }}
          </button>
        </template>
      </AdminToolHeader>
    </template>

    <section
      class="animate-rise rounded-2xl border bg-panel transition-[border-color,box-shadow] duration-300 hover:border-line-strong hover:shadow-[0_18px_50px_-32px_var(--ui-accent)]"
      :class="[compact ? '' : 'mt-5', turns ? 'border-accent/60' : active ? 'border-line-strong' : 'border-line']"
      :style="turns ? 'box-shadow: var(--ui-glow-soft)' : undefined"
      :aria-label="match.youtube_title || match.title"
    >
      <!-- The lane's head: always there, folded or not. -->
      <header class="flex flex-wrap items-center gap-x-4 gap-y-3 px-3 py-3 sm:px-4" :class="compact ? 'cursor-pointer' : ''" @click="onHead">
        <div v-if="compact" class="flex min-w-0 flex-1 basis-64 items-center gap-2.5">
          <button
            type="button"
            class="grid size-8 shrink-0 place-items-center rounded-lg text-ink-muted transition-colors duration-150 hover:bg-bg-deep hover:text-ink"
            :aria-expanded="open"
            :aria-controls="`lane-${matchId}`"
            :aria-label="open ? 'Fold this match' : 'Unfold this match'"
            @click="setOpen(!open)"
          >
            <ChevronDown :size="16" class="transition-transform duration-300 ease-brand" :class="open ? '' : '-rotate-90'" aria-hidden="true" />
          </button>
          <div class="min-w-0">
            <NuxtLink :to="`/admin/matches/${matchId}/pipeline`" class="block truncate font-display text-base font-bold uppercase leading-tight tracking-tight transition-colors duration-150 hover:text-accent sm:text-lg">
              {{ match.youtube_title || match.title }}
            </NuxtLink>
            <p class="truncate text-xs tabular-nums text-ink-subtle">{{ summary }}</p>
          </div>
        </div>

        <ol class="flex flex-wrap items-center gap-1" :class="compact ? '' : 'flex-1'" aria-label="Steps">
          <li v-for="(d, i) in DOCKS" :key="d.id" class="flex items-center gap-1">
            <ChevronRight v-if="i" :size="12" class="text-ink-subtle/50" aria-hidden="true" />
            <button
              type="button"
              class="flex items-center gap-1 rounded-xl border border-line bg-bg-deep/60 py-1 pl-2.5 pr-1 transition-colors duration-150 hover:border-line-strong"
              :class="d.kind && !included(d.kind) ? 'opacity-45' : ''"
              :title="`${d.label}: ${dockState(d).text}`"
              @click="focusDock(d.id)"
            >
              <span class="mr-0.5 font-display text-[0.625rem] font-bold uppercase tracking-[0.12em] text-ink-muted">{{ d.label }}</span>
              <span
                v-for="id in d.steps"
                :key="id"
                class="relative grid size-6 place-items-center overflow-hidden rounded-lg"
                :class="NODE[nodeTone(id)]"
                :title="nodeTitle(id)"
              >
                <span v-if="nodeTone(id) === 'live'" class="absolute inset-y-0 left-0 bg-accent/30 transition-[width] duration-500 ease-brand" :style="{ width: `${Math.max(8, progressOf(id) * 100)}%` }" aria-hidden="true" />
                <span v-if="nodeTone(id) === 'turn'" class="absolute inset-0 rounded-lg bg-accent motion-safe:animate-ping" style="animation-duration: 1.8s" aria-hidden="true" />
                <Check v-if="nodeTone(id) === 'done'" :size="12" class="relative" aria-hidden="true" />
                <CircleAlert v-else-if="nodeTone(id) === 'error'" :size="12" class="relative" aria-hidden="true" />
                <component :is="STEP_ICON[id]" v-else :size="12" class="relative" aria-hidden="true" />
                <span class="sr-only">{{ nodeTitle(id) }}</span>
              </span>
            </button>
          </li>
        </ol>

        <div v-if="compact" class="flex items-center gap-1.5">
          <div class="group relative" @mouseenter="listLocalFiles" @focusin="listLocalFiles">
            <button
              type="button"
              class="btn btn-sm"
              :class="confirmClear ? 'btn-primary' : 'btn-ghost !px-2'"
              :disabled="active || clearing"
              :aria-label="confirmClear ? 'Click again to delete the local files' : 'Delete local files'"
              @click="clearLocalFiles"
            >
              <component :is="clearing ? LoaderCircle : Trash2" :size="14" :class="clearing ? 'animate-spin' : ''" aria-hidden="true" />
              <template v-if="confirmClear">Click again</template>
            </button>
            <div class="pointer-events-none absolute right-0 top-full z-30 mt-2 hidden w-max max-w-md rounded-xl p-3 text-xs glass-menu group-hover:block group-focus-within:block" role="tooltip">
              <p v-if="!localFiles" class="text-ink-subtle">Listing…</p>
              <p v-else-if="!localFiles.length" class="text-ink-subtle">Nothing on this machine for this match.</p>
              <template v-else>
                <p class="mb-1.5 text-ink-muted">Delete local files ({{ gb(localTotal) }}), not on YouTube:</p>
                <ul class="flex flex-col gap-0.5">
                  <li v-for="f in localFiles" :key="f.name" class="flex justify-between gap-4">
                    <span class="truncate font-mono">{{ f.name }}</span><span class="shrink-0 tabular-nums text-ink-subtle">{{ gb(f.bytes) }}</span>
                  </li>
                </ul>
              </template>
            </div>
          </div>
          <NuxtLink v-if="yourTurn" :to="OPEN[yourTurn.id]!.to" class="btn btn-sm btn-primary">
            <BellRing :size="14" aria-hidden="true" /> {{ OPEN[yourTurn.id]!.label }}
          </NuxtLink>
          <span v-if="allDone" class="inline-flex items-center gap-1.5 px-2 font-display text-xs font-semibold uppercase tracking-[0.1em] text-ink-subtle"><Check :size="14" aria-hidden="true" /> Done</span>
          <button v-else-if="!active" type="button" class="btn btn-sm btn-ghost" :disabled="!match.youtube_video_id" @click="start">
            <component :is="Play" :size="14" aria-hidden="true" /> {{ started ? 'Resume' : 'Start' }}
          </button>
          <button v-else type="button" class="btn btn-sm btn-ghost" :disabled="pauseAsked" @click="pause">
            <Pause :size="14" aria-hidden="true" /> {{ pauseAsked ? 'Pausing…' : 'Pause' }}
          </button>
        </div>
      </header>

      <!-- How far the chain is. -->
      <div class="mx-3 h-0.5 overflow-hidden rounded-full bg-bg-deep sm:mx-4" aria-hidden="true">
        <div class="h-full rounded-full transition-[width] duration-700 ease-brand" :class="active ? 'shimmer bg-gradient-to-r from-brand to-accent shadow-[var(--ui-glow-strong)]' : allDone ? 'bg-gradient-to-r from-brand/70 to-accent/70' : 'bg-gradient-to-r from-brand/50 to-accent/50'" :style="{ width: `${counted.length ? (doneCount / counted.length) * 100 : 0}%` }" />
      </div>

      <!-- The four cards; folded on a session screen. -->
      <div
        :id="`lane-${matchId}`"
        class="grid transition-[grid-template-rows] duration-300 ease-brand"
        :class="expanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'"
        :inert="!expanded || undefined"
      >
        <div class="min-h-0 overflow-hidden">
          <p v-if="match.video_kind !== 'raw'" class="mx-3 mt-3 rounded-xl border border-accent/40 bg-accent/10 px-4 py-3 text-sm sm:mx-4">
            This is not the raw recording. The pipeline runs on the raw video of the match.
          </p>

          <div class="grid gap-3 p-3 sm:grid-cols-2 sm:p-4 xl:grid-cols-4">
            <section
              v-for="d in DOCKS"
              :key="d.id"
              :ref="el => el ? dockEls.set(d.id, el as HTMLElement) : dockEls.delete(d.id)"
              class="flex scroll-mt-24 flex-col rounded-2xl border bg-bg-deep/40 transition-[border-color,box-shadow,opacity] duration-300 hover:border-accent/30"
              :class="[
                dockState(d).tone === 'turn' || dockState(d).tone === 'error' ? 'border-accent/70' : dockState(d).tone === 'live' ? 'border-line-strong' : 'border-line',
                d.kind && !included(d.kind) ? 'opacity-60' : '',
              ]"
              :style="dockState(d).tone === 'turn' ? 'box-shadow: var(--ui-glow-soft)' : undefined"
              :aria-label="d.label"
            >
              <!-- Card head: the picture it goes up with, the name, where it stands. -->
              <div class="flex items-center gap-3 p-3">
                <component
                  :is="picture(d).to ? NuxtLink : 'div'"
                  :to="picture(d).to ?? undefined"
                  class="relative block aspect-video shrink-0 overflow-hidden rounded-lg bg-bg-deep ring-1 ring-line"
                  :class="compact ? 'w-24' : 'w-32'"
                >
                  <img v-if="picture(d).src" :src="picture(d).src!" alt="" class="absolute inset-0 h-full w-full" :class="d.kind === 'shorts' && !linkedOf('shorts') ? 'object-contain' : 'object-cover'" loading="lazy">
                  <span v-else class="absolute inset-0 grid place-items-center text-ink-subtle/50"><component :is="d.icon" :size="20" aria-hidden="true" /></span>
                </component>
                <div class="min-w-0 flex-1">
                  <h3 class="flex items-center gap-1.5 font-display text-sm font-bold uppercase tracking-[0.1em]">
                    <component :is="d.icon" :size="14" class="text-accent" aria-hidden="true" /> {{ d.label }}
                  </h3>
                  <component
                    :is="youtubeUrl(d) ? 'a' : 'span'"
                    :href="youtubeUrl(d) ?? undefined"
                    :target="youtubeUrl(d) ? '_blank' : undefined"
                    :rel="youtubeUrl(d) ? 'noopener' : undefined"
                    :title="youtubeUrl(d) ? 'Watch it on YouTube' : undefined"
                    class="mt-1 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-display text-[0.625rem] font-bold uppercase tracking-widest"
                    :class="[TONE[dockState(d).tone], youtubeUrl(d) ? 'transition-opacity duration-150 hover:opacity-80' : '']"
                  >
                    <BellRing v-if="dockState(d).tone === 'turn'" :size="10" aria-hidden="true" />
                    <LoaderCircle v-else-if="dockState(d).tone === 'live'" :size="10" class="animate-spin" aria-hidden="true" />
                    <Check v-else-if="dockState(d).tone === 'done'" :size="10" aria-hidden="true" />
                    {{ dockState(d).text }}
                    <ExternalLink v-if="youtubeUrl(d)" :size="9" aria-hidden="true" />
                  </component>
                </div>
                <div class="flex flex-col items-end gap-1.5 self-start">
                  <NuxtLink
                    :to="`/admin/matches/${matchId}${d.tool.path}`"
                    class="grid size-7 place-items-center rounded-lg text-ink-subtle transition-colors duration-150 hover:bg-bg-deep hover:text-ink"
                    :title="`Open the ${d.tool.label}`"
                    :aria-label="`Open the ${d.tool.label}`"
                  >
                    <Wand2 :size="14" aria-hidden="true" />
                  </NuxtLink>
                  <!-- In the chain: a switch. -->
                  <button
                    v-if="d.kind"
                    type="button"
                    role="switch"
                    :aria-checked="included(d.kind)"
                    :aria-label="`${d.label} in the chain`"
                    :title="included(d.kind) ? 'In the chain: click to leave it out' : 'Left out: click to make it in the chain'"
                    class="relative h-4 w-7 rounded-full transition-colors duration-200"
                    :class="included(d.kind) ? 'bg-brand shadow-[0_0_12px_-3px_var(--ui-accent)]' : 'bg-line-strong'"
                    @click="toggleSkip(d.kind)"
                  >
                    <span class="absolute top-0.5 size-3 rounded-full bg-white shadow-sm transition-[left] duration-200 ease-brand" :class="included(d.kind) ? 'left-3.5' : 'left-0.5'" />
                  </button>
                </div>
              </div>

              <!-- The steps, as a timeline. -->
              <ol class="flex flex-1 flex-col px-3 pb-3">
                <li
                  v-for="(id, j) in d.steps"
                  :key="id"
                  class="relative pb-3 pl-9 last:pb-0 transition-opacity duration-200"
                  :class="step(id).status === 'todo' && !ready(byId[id]) ? 'opacity-50' : ''"
                >
                  <span v-if="j < d.steps.length - 1" class="absolute bottom-0 left-[11px] top-7 w-px" :class="step(id).status === 'done' ? 'bg-accent/35' : 'bg-line'" aria-hidden="true" />
                  <span class="absolute left-0 top-0 grid size-6 place-items-center overflow-hidden rounded-lg" :class="NODE[nodeTone(id)]">
                    <span v-if="nodeTone(id) === 'turn'" class="absolute inset-0 rounded-lg bg-accent motion-safe:animate-ping" style="animation-duration: 1.8s" aria-hidden="true" />
                    <Check v-if="step(id).status === 'done'" :size="12" class="relative" aria-hidden="true" />
                    <CircleAlert v-else-if="step(id).status === 'error'" :size="12" class="relative" aria-hidden="true" />
                    <component :is="STEP_ICON[id]" v-else :size="12" class="relative" aria-hidden="true" />
                  </span>

                  <div class="flex min-h-6 items-center gap-2">
                    <div class="min-w-0 flex-1">
                      <p class="text-sm font-medium leading-tight">{{ byId[id].label }}</p>
                      <p class="truncate text-[0.6875rem] leading-tight" :class="step(id).status === 'error' ? 'text-accent' : 'text-ink-subtle'" :title="detailOf(id)">{{ detailOf(id) }}</p>
                    </div>
                    <template v-if="liveFor(id)?.state === 'running' && liveFor(id)!.jobId">
                      <button
                        type="button"
                        class="grid size-7 place-items-center rounded-lg text-ink-subtle transition-colors duration-150 hover:bg-bg-deep hover:text-ink"
                        :title="liveFor(id)!.paused ? 'Resume the render' : 'Pause the render (it stays where it is)'"
                        :aria-label="liveFor(id)!.paused ? 'Resume the render' : 'Pause the render'"
                        @click="pauseRender(id, !liveFor(id)!.paused)"
                      >
                        <Play v-if="liveFor(id)!.paused" :size="13" aria-hidden="true" />
                        <Pause v-else :size="13" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        class="grid size-7 place-items-center rounded-lg text-ink-subtle transition-colors duration-150 hover:bg-accent/15 hover:text-accent"
                        title="Cancel the render (change the edit, then Render again: the pieces already cut are kept when they did not change)"
                        aria-label="Cancel the render"
                        @click="cancelRender(id)"
                      >
                        <Square :size="12" aria-hidden="true" />
                      </button>
                    </template>
                    <span v-if="step(id).status === 'running' || (liveFor(id) && liveFor(id)!.state !== 'error')" class="font-mono text-xs tabular-nums">{{ Math.round(progressOf(id) * 100) }}%<template v-if="leftOf(id) !== null"> · {{ formatTimeLeft(leftOf(id)!) }}</template></span>
                    <span v-else-if="step(id).status !== 'done' && leftOf(id) !== null" class="font-mono text-xs tabular-nums text-ink-subtle" title="How long it took last time at this quality">~{{ formatTimeLeft(leftOf(id)!) }}</span>
                    <button
                      v-else-if="!active && (step(id).status === 'done' || step(id).status === 'error')"
                      type="button"
                      class="grid size-7 place-items-center rounded-lg text-ink-subtle transition-colors duration-150 hover:bg-bg-deep hover:text-ink"
                      :title="`Run ${d.label} · ${byId[id].label} again on the next Start`"
                      :aria-label="`Redo ${d.label} ${byId[id].label}`"
                      @click="redo(id)"
                    >
                      <RotateCcw :size="13" aria-hidden="true" />
                    </button>
                  </div>

                  <!-- Machine step: a thin bar. -->
                  <div v-if="(!byId[id].human && step(id).status === 'running') || (liveFor(id) && liveFor(id)!.state !== 'error')" class="mt-2 h-1 overflow-hidden rounded-full bg-bg-deep">
                    <div class="shimmer h-full rounded-full bg-gradient-to-r from-brand to-accent shadow-[0_0_10px_-2px_var(--ui-accent)] transition-[width] duration-500 ease-brand" :style="{ width: `${Math.max(2, progressOf(id) * 100)}%` }" />
                  </div>

                  <!-- One way forward per step. -->
                  <button
                    v-if="!active && id === 'download' && (step(id).status !== 'done' || !source.cached.value) && step(id).status !== 'running'"
                    type="button"
                    class="btn btn-sm btn-ghost mt-2 w-full"
                    :disabled="!match?.youtube_video_id"
                    :title="`Download the raw at ${state.height === 2160 ? '4K' : `${state.height}p`} (the Quality setting), nothing else`"
                    @click="renderOnly(id)"
                  >
                    <Download :size="13" aria-hidden="true" /> Download source
                  </button>
                  <button
                    v-if="!active && (id === 'yt-render' || id === 'hl-render') && step(id).status !== 'running' && !liveFor(id)"
                    type="button"
                    class="btn btn-sm btn-ghost mt-2 w-full"
                    :disabled="step('tag').status !== 'done' || !match?.youtube_video_id"
                    :title="step('tag').status !== 'done' ? 'Tag the match first' : `Render the ${d.label} video only${step('download').status === 'done' ? '' : ' (downloads the raw first)'}`"
                    @click="renderOnly(id)"
                  >
                    <Play :size="13" aria-hidden="true" /> {{ step(id).status === 'done' ? 'Render again' : 'Render' }}
                  </button>
                  <NuxtLink v-else-if="!active && id === 'sh-make' && step(id).status !== 'waiting' && !liveFor(id)" :to="OPEN[id]!.to" class="btn btn-sm btn-ghost mt-2 w-full">
                    <Smartphone :size="13" aria-hidden="true" /> Pick &amp; render
                  </NuxtLink>
                  <NuxtLink v-if="id === 'tag' && step(id).status !== 'waiting'" :to="OPEN.tag!.to" class="btn btn-sm btn-ghost mt-2 w-full">
                    <Tag :size="13" aria-hidden="true" /> {{ step(id).status === 'done' ? 'Edit the tags' : 'Open the Tagger' }}
                  </NuxtLink>
                  <NuxtLink v-if="step(id).status === 'waiting' && OPEN[id] && !liveFor(id)" :to="OPEN[id]!.to" class="btn btn-sm btn-primary mt-2 w-full">
                    Open the {{ OPEN[id]!.label }}
                  </NuxtLink>

                  <!-- Upload: to YouTube from here, or by hand with the folder and the text. -->
                  <template v-if="byId[id].upload && kits[byId[id].upload!] && step(id).status !== 'done' && ready(byId[id])">
                    <div v-if="uploads[byId[id].upload!]?.state === 'running' || uploads[byId[id].upload!]?.state === 'done'" class="mt-2">
                      <div class="h-1 overflow-hidden rounded-full bg-bg-deep">
                        <div class="h-full rounded-full bg-gradient-to-r from-brand to-accent transition-[width] duration-500 ease-brand" :style="{ width: `${Math.max(2, uploads[byId[id].upload!]!.progress * 100)}%` }" />
                      </div>
                      <p class="mt-1 flex justify-between text-[0.6875rem] text-ink-subtle">
                        <span class="truncate">{{ uploads[byId[id].upload!]!.message }}</span>
                        <span class="font-mono tabular-nums text-ink">{{ Math.round(uploads[byId[id].upload!]!.progress * 100) }}%</span>
                      </p>
                    </div>
                    <form v-else-if="forms[byId[id].upload!]?.open" class="mt-2 flex flex-col gap-2.5 rounded-xl border border-line bg-bg p-3" @submit.prevent="startUpload(byId[id].upload!)">
                      <label class="block">
                        <span class="flex justify-between text-[0.6875rem] text-ink-subtle">Title <span class="font-mono tabular-nums" :class="forms[byId[id].upload!]!.title.length > 100 ? 'text-accent' : ''">{{ forms[byId[id].upload!]!.title.length }}/100</span></span>
                        <input v-model="forms[byId[id].upload!]!.title" maxlength="100" required class="field mt-1 text-sm">
                      </label>
                      <label class="block">
                        <span class="text-[0.6875rem] text-ink-subtle">Description</span>
                        <textarea v-model="forms[byId[id].upload!]!.description" rows="4" maxlength="5000" class="field mt-1 font-mono text-[0.6875rem]" />
                      </label>
                      <fieldset>
                        <legend class="text-[0.6875rem] text-ink-subtle">Visibility</legend>
                        <div class="mt-1 grid grid-cols-3 gap-1 rounded-lg border border-line bg-bg-deep p-1">
                          <label v-for="p in PRIVACY" :key="p.id" class="cursor-pointer rounded-md py-1 text-center text-xs transition-colors duration-150 has-[:checked]:bg-brand has-[:checked]:text-on-brand has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent">
                            <input v-model="forms[byId[id].upload!]!.privacy" type="radio" :value="p.id" class="sr-only">{{ p.label }}
                          </label>
                        </div>
                      </fieldset>
                      <fieldset>
                        <legend class="text-[0.6875rem] text-ink-subtle">Made for kids? (required by YouTube)</legend>
                        <div class="mt-1 flex flex-col gap-1 text-xs">
                          <label class="flex items-center gap-2"><input v-model="forms[byId[id].upload!]!.madeForKids" type="radio" :value="false" required class="accent-[var(--ui-accent)]"> No, it's not made for kids</label>
                          <label class="flex items-center gap-2"><input v-model="forms[byId[id].upload!]!.madeForKids" type="radio" :value="true" class="accent-[var(--ui-accent)]"> Yes, it's made for kids</label>
                        </div>
                      </fieldset>
                      <div class="flex gap-1.5">
                        <button type="submit" class="btn btn-sm btn-primary flex-1" :disabled="!formValid(forms[byId[id].upload!])">
                          <UiYouTubeGlyph :size="14" /> Upload to YouTube
                        </button>
                        <button type="button" class="btn btn-sm btn-ghost" @click="forms[byId[id].upload!]!.open = false">Cancel</button>
                      </div>
                    </form>
                    <p v-if="uploads[byId[id].upload!]?.state === 'error'" class="mt-2 text-[0.6875rem] text-accent">{{ uploads[byId[id].upload!]!.message }}</p>
                    <div v-if="!forms[byId[id].upload!]?.open && uploads[byId[id].upload!]?.state !== 'running'" class="mt-2 flex items-center gap-1">
                      <button
                        v-if="!notes[byId[id].upload!]?.videoId"
                        type="button"
                        class="btn btn-sm min-w-0 flex-1"
                        :class="step(id).status === 'waiting' ? 'btn-primary' : 'btn-ghost'"
                        :disabled="byId[id].upload === 'highlights' && !linkedOf('match')"
                        :title="byId[id].upload === 'highlights' && !linkedOf('match') ? 'The full video goes up first' : 'Upload this video to your YouTube channel'"
                        @click="openForm(byId[id].upload!)"
                      >
                        <UiYouTubeGlyph :size="14" /> Upload
                      </button>
                      <span v-else class="flex-1" />
                      <button v-if="step(id).status === 'waiting'" type="button" class="grid size-8 place-items-center rounded-lg text-ink-subtle transition-colors duration-150 hover:bg-bg-deep hover:text-ink" title="Look for it on the channel now" aria-label="Check the channel now" @click="wakeAll">
                        <RefreshCw :size="13" aria-hidden="true" />
                      </button>
                      <button type="button" class="grid size-8 place-items-center rounded-lg text-ink-subtle transition-colors duration-150 hover:bg-bg-deep hover:text-ink" title="Open the folder: the video and its thumbnail, to upload by hand" aria-label="Open the upload folder" @click="openFolder(byId[id].upload!)">
                        <FolderOpen :size="14" aria-hidden="true" />
                      </button>
                      <button type="button" class="grid size-8 place-items-center rounded-lg text-ink-subtle transition-colors duration-150 hover:bg-bg-deep hover:text-ink" title="Copy the title" :aria-label="`Copy the ${d.label} title`" @click="copy(kits[byId[id].upload!]!.title, `${id}-t`)">
                        <Check v-if="copied === `${id}-t`" :size="14" class="text-accent" aria-hidden="true" /><Copy v-else :size="14" aria-hidden="true" />
                      </button>
                      <button type="button" class="grid size-8 place-items-center rounded-lg text-ink-subtle transition-colors duration-150 hover:bg-bg-deep hover:text-ink" title="Copy the description" :aria-label="`Copy the ${d.label} description`" @click="copy(kits[byId[id].upload!]!.description, `${id}-d`)">
                        <Check v-if="copied === `${id}-d`" :size="14" class="text-accent" aria-hidden="true" /><AlignLeft v-else :size="14" aria-hidden="true" />
                      </button>
                      <a href="https://studio.youtube.com" target="_blank" rel="noopener" class="grid size-8 place-items-center rounded-lg text-ink-subtle transition-colors duration-150 hover:bg-bg-deep hover:text-ink" title="YouTube Studio" aria-label="Open YouTube Studio">
                        <ExternalLink :size="14" aria-hidden="true" />
                      </a>
                    </div>
                    <p v-if="folderError[byId[id].upload!] || kits[byId[id].upload!]!.folderError" class="mt-1 text-[0.6875rem] text-accent">
                      {{ folderError[byId[id].upload!] || kits[byId[id].upload!]!.folderError }}
                    </p>
                  </template>

                  <!-- End screen and card, set in Studio after the upload (match and highlights). -->
                  <div v-if="byId[id].upload && byId[id].upload !== 'shorts' && linkedOf(byId[id].upload!)" class="mt-2 flex items-center gap-1.5 text-[0.6875rem] text-ink-muted">
                    <span class="min-w-0 flex-1 truncate" :class="notes[byId[id].upload!]?.studio?.startsWith('Studio') ? 'text-accent' : ''" :title="notes[byId[id].upload!]?.studio ?? ''">
                      {{ studioBusy[byId[id].upload!] ? 'Setting up the end screen in Studio…' : notes[byId[id].upload!]?.studio ?? 'End screen not set up yet' }}
                    </span>
                    <button type="button" class="btn btn-sm btn-ghost !min-h-7 !px-2" :disabled="studioBusy[byId[id].upload!]" title="Set the end screen (and the highlights' card) in Studio now" @click="redoStudio(byId[id].upload!)">
                      End screen
                    </button>
                    <button v-if="notes[byId[id].upload!]?.studio?.includes('signed out')" type="button" class="btn btn-sm btn-ghost !min-h-7 !px-2" title="Opens Studio in the automation's own Chrome: sign in once, close it, then retry" @click="studioSignIn">
                      Sign in
                    </button>
                  </div>
                </li>
              </ol>

              <!-- The raw's source on disk: gigabytes, deleted by hand. -->
              <div v-if="!d.kind && source.cached.value" class="mt-auto border-t border-line px-3 py-2">
                <button
                  type="button"
                  class="flex w-full items-center justify-center gap-1.5 rounded-lg py-1 text-[0.6875rem] transition-colors duration-150"
                  :class="confirmDelete ? 'bg-accent text-white' : 'text-ink-subtle hover:text-accent'"
                  :disabled="active"
                  title="Delete the downloaded video from this machine (it stays on YouTube)"
                  @click="deleteSource"
                >
                  <Trash2 :size="12" aria-hidden="true" /> {{ confirmDelete ? 'Click again to delete' : 'Delete source' }}
                </button>
              </div>
            </section>
          </div>
        </div>
      </div>
    </section>

    <!-- The tool a render runs through, out of sight. -->
    <div v-if="mounted" class="hidden" aria-hidden="true">
      <Suspense>
        <PublishTool v-if="mounted === 'youtube'" ref="tool" :match-id="matchId" />
        <LazyReelEditor v-else ref="tool" orientation="landscape" :match-id="matchId" />
      </Suspense>
    </div>
  </div>
</template>

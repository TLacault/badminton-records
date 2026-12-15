<script setup lang="ts">
import type { Database } from '~/types/database.types'
import type { BreakInput, MatchConfig, MatchFormat, Side, Slot } from '~~/shared/badminton'
import type { BoardState } from '~~/shared/publish'
import type { ReelBrand, ReelClip, ReelJob, ReelProject, ReelSong, TimelinePiece } from '~~/shared/reel'
import { ClipboardPaste, Keyboard, Copy, CopyPlus, Gauge, Image as ImageIcon, Metronome, MonitorPlay, Music, Pause, Play, Redo2, RotateCcw, Scissors, Sliders, Smartphone, Sparkles, MoveHorizontal, SquareSplitHorizontal, Trash2, Undo2, ZoomIn, ZoomOut } from '@lucide/vue'
import ReelGuide from './Guide.vue'
import { deriveMatch } from '~~/shared/badminton'
import { boardAt, boardChanges, boardKey, cardText, clipDescription, clipEditMap, clipTitle, defaultThumbnailLines, defaultTitle, FAMILIES, familyOf, matchResult, readSettings, sideName, sideRanks, SITE_URL } from '~~/shared/publish'
import {
  clipFromRally,
  clipId,
  newProject,
  makeClip,
  clipsFromHighlights,
  pieceAt,
  sourceTimeAt,
  SPEEDS,
  splitClip,
  trimClip,
  isNeutral,
  BEAT_DIVISIONS,
  bookendSeconds,
  DEFAULT_LEAD_SECONDS,
  DEFAULT_TAIL_SECONDS,
  projectFileName,
  showsScoreboard,
  timeline,
  totalDuration,
} from '~~/shared/reel'

/**
 * The clip maker for one match: a vertical (Shorts / Reels / Stories) or a
 * landscape highlights cut.
 *
 * A match is already tagged rally by rally, and the good ones are already
 * starred — which means the compilation nobody wanted to sit down and edit is
 * mostly already described. This page turns that description into a film: the
 * highlights become clips, a song is fetched and trimmed to fit them, and
 * ffmpeg cuts the mp4.
 *
 * Everything on screen is one project object. Preview, ribbon, panels and
 * export all read it and nothing else, so what you are watching and what would
 * be rendered cannot come apart.
 */

/**
 * The cutting room for one of the two films made from a match's rallies:
 * Highlights (landscape: every starred point in a row) or Shorts (portrait: a
 * few shots under music). Two projects, saved apart, never sharing clips.
 */
const props = defineProps<{ orientation: 'portrait' | 'landscape', /** The pipeline's match (a session runs several); else the route's. */ matchId?: string }>()
/** The film's name, in titles, descriptions and the render map. */
const format = computed(() => (props.orientation === 'landscape' ? 'Highlights' : 'Shorts') as 'Highlights' | 'Shorts')

const { t } = useI18n()
const client = useSupabaseClient<Database>()
const route = useRoute()
const matchId = props.matchId ?? route.params.id as string

const { project, edit, patch, addClips, updateClip, removeClip, moveClip, sortClips, undo, canUndo, redo, canRedo, reset, download: saveProject, openFile } = useReelProject(matchId, props.orientation)
const { caps, canRender, refresh: refreshCapabilities } = useReelCapabilities()

const videoId = computed(() => project.value.videoId)
const source = useReelSource(videoId)
const music = useReelMusic(project, edit)
const renderJob = useReelJob()

const selectedId = ref<string | null>(null)
const tab = ref<'clips' | 'music' | 'look' | 'thumbnail' | 'export'>('clips')
const stage = ref<{
  position: number
  duration: number
  playing: boolean
  index: number
  seek: (seconds: number, options?: { keepPlaying?: boolean }) => void
  goToPiece: (index: number) => void
  step: (delta: 1 | -1) => void
  toggle: () => void
  pause: () => void
} | null>(null)

// ── The match ───────────────────────────────────────────────────────────────

const { data: bundle } = await useAsyncData(`clip-${matchId}`, async () => {
  const [match, participants, rallies, setStarts, breaks] = await Promise.all([
    client.from('matches').select('*, match_types(slug, label)').eq('id', matchId).maybeSingle(),
    client.from('match_players').select('slot, player_id, players(*)').eq('match_id', matchId),
    client.from('rallies').select('*').eq('match_id', matchId).order('idx'),
    client.from('match_set_starts').select('*').eq('match_id', matchId),
    client.from('match_breaks').select('*').eq('match_id', matchId).order('idx'),
  ])
  return {
    match: match.data,
    participants: participants.data ?? [],
    rallies: rallies.data ?? [],
    setStarts: setStarts.data ?? [],
    breaks: breaks.data ?? [],
  }
})

const info = computed(() => (bundle.value?.match ? matchInfoFrom(bundle.value.match, bundle.value.participants) : null))
const family = computed(() => (info.value ? familyOf(info.value) : null))

// The project follows its match: the video and the title come from the row,
// whatever a saved draft or an opened file said. Assigned, not patched, so it is not an undo step.
onMounted(() => {
  const m = bundle.value?.match
  if (!m || !info.value || !family.value) return
  const title = defaultTitle(info.value, family.value.id)
  const name = clipTitle(info.value, family.value.id, format.value)
  // The name follows the generated one until someone renames it (an older draft
  // was named after the YouTube title).
  const generated = [title, project.value.matchTitle, ...(['Highlights', 'Shorts', 'Edit'] as const).map(f => clipTitle(info.value!, family.value!.id, f))]
  const untouched = !project.value.clips.length || generated.includes(project.value.name)
  // The YouTube version's look is the match's look: the highlights and the Short take it too.
  const ytLook = readSettings(m.publish_settings).adjust
  const adjust = isNeutral(ytLook) ? project.value.adjust : ytLook
  if ((props.orientation === 'landscape' && project.value.orientation !== 'landscape') || project.value.videoId !== m.youtube_video_id || project.value.matchTitle !== title || (untouched && project.value.name !== name) || JSON.stringify(adjust) !== JSON.stringify(project.value.adjust)) {
    project.value = {
      ...project.value,
      videoId: m.youtube_video_id,
      matchTitle: title,
      orientation: props.orientation === 'landscape' ? 'landscape' : project.value.orientation,
      name: untouched ? name : project.value.name,
      adjust,
    }
  }
})

const derived = computed(() => {
  const match = bundle.value?.match
  if (!match) return null
  const config: MatchConfig = {
    format: match.format as MatchFormat,
    rules: {
      bestOf: match.best_of,
      pointsToWin: match.points_to_win,
      winBy: match.win_by,
      pointsCap: match.points_cap,
    },
    initialServerSide: match.initial_server_side as Side | null,
    side1RightCourtSlot: match.side1_right_court_slot as Slot | null,
    side2RightCourtSlot: match.side2_right_court_slot as Slot | null,
    setStarts: (bundle.value?.setStarts ?? []).map(s => ({
      setNumber: s.set_number,
      serverSlot: s.server_slot as Slot | null,
      side1RightCourtSlot: s.side1_right_court_slot as Slot | null,
      side2RightCourtSlot: s.side2_right_court_slot as Slot | null,
    })),
  }
  return deriveMatch(config, (bundle.value?.rallies ?? []).map(r => ({
    idx: r.idx,
    winnerSide: r.winner_side as Side | null,
    isLet: r.is_let,
    isHighlight: r.is_highlight,
    scoredByPlayerId: r.scored_by_player_id,
    endedAtSeconds: Number(r.ended_at_seconds),
  })))
})

const breaks = computed<BreakInput[]>(() =>
  (bundle.value?.breaks ?? []).map(b => ({
    idx: b.idx,
    startsAtSeconds: Number(b.starts_at_seconds),
    endsAtSeconds: b.ends_at_seconds === null ? null : Number(b.ends_at_seconds),
  })),
)

/** An edit made elsewhere, imported: it replaces the match video as the footage. */
const imported = computed(() => project.value.imported ?? null)

/** The footage's own length: the import's, else the match file's, else YouTube's. */
const sourceDuration = computed(() =>
  imported.value?.duration || source.duration.value || Number(bundle.value?.match?.youtube_duration_seconds ?? 0),
)

/** What the stage and the filmstrip play. */
const footageUrl = computed(() => (imported.value ? `/api/reel/media/import/${imported.value.id}` : source.previewUrl.value))

const importJob = useReelJob()
const importError = ref<string | null>(null)
const importing = computed(() => (importJob.running.value ? importJob.progress.value ?? 0 : null))

/** Uploads an edit, then makes it the footage: one shot spanning all of it, its sound at full volume. */
async function importEdit(file: File) {
  importError.value = null
  try {
    const started = await $fetch<{ id: string, job: ReelJob }>('/api/reel/import', { method: 'POST', body: file })
    const result = await importJob.watch(started.job)
    const duration = Number(result.duration) || 0
    edit((draft) => {
      draft.imported = { id: started.id, name: file.name, duration }
      draft.clips = [makeClip(0, duration)]
      draft.output = { ...draft.output, matchAudio: 1 }
    })
    selectedId.value = null
    nextTick(() => stage.value?.seek(0, { keepPlaying: false }))
  }
  catch (cause) {
    importError.value = (cause as { statusMessage?: string })?.statusMessage ?? (cause instanceof Error ? cause.message : String(cause))
  }
}

function leaveImport() {
  edit((draft) => {
    draft.imported = null
    draft.clips = []
    draft.output = { ...draft.output, matchAudio: newProject(draft.orientation).output.matchAudio }
  })
  selectedId.value = null
}

// ── Branding ────────────────────────────────────────────────────────────────

/**
 * The intro / outro (and, portrait, the frame) are drawn per match and
 * orientation by HyperFrames (brand/video/), from the same card text as the
 * YouTube intro. Drawn once and cached on the server; until then (or on a host
 * without HyperFrames) the preview shows black bands and no bookends.
 */
const brand = computed<ReelBrand | null>(() => {
  const i = info.value
  const f = family.value
  if (!i || !f || !derived.value) return null
  const card = cardText(i, f.id)
  const result = matchResult(derived.value)
  const sides = [sideName(i, 0).toUpperCase(), sideName(i, 1).toUpperCase()]
  return {
    colour: f.colour,
    frame: { tag: card.tag, event: card.event, detail: card.detail, place: card.place, s1: sides[0]!, s2: sides[1]! },
    intro: {
      tag: card.tag,
      event: card.event,
      detail: card.detail,
      s1a: (i.sides[0].full[0] ?? '').toUpperCase(),
      s1b: (i.sides[0].full[1] ?? '').toUpperCase(),
      s2a: (i.sides[1].full[0] ?? '').toUpperCase(),
      s2b: (i.sides[1].full[1] ?? '').toUpperCase(),
      r1: sideRanks(i, 0),
      r2: sideRanks(i, 1),
      place: card.place,
    },
    outro: {
      s1: sides[0]!,
      s2: sides[1]!,
      sets: result.sets.map(s => s.join('-')).join(','),
      winner: result.winner ? String(result.winner) : '',
      detail: [card.event, card.detail].filter(Boolean).join(' · '),
      r1: sideRanks(i, 0),
      r2: sideRanks(i, 1),
    },
  }
})

type Drawn = { frame: string | null, intro: string, outro: string }
const drawn = ref<Drawn | null>(null)
const drawing = ref(false)
/** The Shorts tool films either format; the highlights tool only landscape. */
const orientation = computed(() => (props.orientation === 'landscape' ? 'landscape' : project.value.orientation))
/** A landscape Short is the match alone: no intro, outro, frame or scoreboard. */
const videoOnly = computed(() => props.orientation === 'portrait' && orientation.value === 'landscape')
function setFormat(next: 'portrait' | 'landscape') {
  if (next === project.value.orientation) return
  patch({ orientation: next })
}
/** A landscape Short keeps the portrait bookends' choices and time, drawn black. */
const detailsKey = computed(() => (videoOnly.value ? 'portrait' : orientation.value))
const details = computed(() => project.value.details[detailsKey.value])

async function draw() {
  drawn.value = null
  if (!brand.value || !caps.value?.render || videoOnly.value) return
  drawing.value = true
  const wanted = JSON.stringify([orientation.value, details.value])
  try {
    const result = await $fetch<Drawn>('/api/reel/brand', { method: 'POST', body: { ...brand.value, orientation: orientation.value, details: details.value } })
    // A switch while drawing leaves this answer for the other choice.
    if (wanted === JSON.stringify([orientation.value, details.value])) drawn.value = result
  }
  catch {
    drawn.value = null
  }
  finally {
    drawing.value = false
  }
}
watch([() => JSON.stringify(brand.value), () => caps.value?.render, orientation, () => JSON.stringify(details.value)], draw, { immediate: true })

const media = (kind: string, id: string | null | undefined) => (id ? `/api/reel/media/${kind}/${id}` : null)
const bookends = computed(() => (videoOnly.value ? bookendSeconds('portrait', details.value) : drawn.value ? bookendSeconds(orientation.value, details.value) : {}))

function toggleDetails(part: 'intro' | 'outro') {
  patch({ details: { ...project.value.details, [detailsKey.value]: { ...details.value, [part]: !details.value[part] } } })
}

// ── The edit ────────────────────────────────────────────────────────────────

const pieces = computed(() => timeline(project.value, bookends.value))
const filmSeconds = computed(() => totalDuration(project.value, bookends.value))

const clipPieces = computed(() => pieces.value.filter(p => p.kind === 'clip'))

function rebuild({ lead, tail }: { lead: number, tail: number }) {
  const states = derived.value?.rallyStates ?? []
  addClips(
    clipsFromHighlights(states, breaks.value, { lead, tail, duration: sourceDuration.value }),
    { replace: true },
  )
  selectedId.value = null
}

// Highlights start as every starred point in a row; Shorts start empty (a few shots, picked by hand).
/** Starts the film over; Highlights refill with every starred point. */
function resetFilm() {
  reset()
  selectedId.value = null
  if (props.orientation === 'landscape') rebuild({ lead: DEFAULT_LEAD_SECONDS, tail: DEFAULT_TAIL_SECONDS })
}

// After mount: the saved project is restored then, and must not be overwritten first.
onMounted(() => watch(() => derived.value?.rallyStates.length, () => {
  if (props.orientation === 'landscape' && !imported.value && !project.value.clips.length && derived.value?.rallyStates.some(s => s.isHighlight)) rebuild({ lead: DEFAULT_LEAD_SECONDS, tail: DEFAULT_TAIL_SECONDS })
}, { immediate: true }))

// ── Shots: the timeline's verbs ─────────────────────────────────────────────

const timelineEl = ref<{ zoomBy: (factor: number) => void } | null>(null)
const selected = computed(() => project.value.clips.find(c => c.id === selectedId.value) ?? null)

/** A rally watched on the stage before it goes in; the film's playhead waits at `resumeAt`. */
const preview = ref<{ idx: number, piece: TimelinePiece } | null>(null)
const resumeAt = ref(0)
const stagePieces = computed(() => (preview.value ? [preview.value.piece] : pieces.value))
/** The film's playhead, preview or not. */
const playhead = computed(() => (preview.value ? resumeAt.value : stage.value?.position ?? 0))

function previewRally(idx: number) {
  const rally = derived.value?.rallyStates.find(s => s.idx === idx)
  if (!rally) return
  const clip = clipFromRally(rally, breaks.value, { duration: sourceDuration.value })
  if (!preview.value) resumeAt.value = stage.value?.position ?? 0
  stage.value?.pause()
  preview.value = { idx, piece: { id: 'preview', kind: 'clip', clip, from: clip.from, to: clip.to, speed: 1, startsAt: 0, outSeconds: clip.to - clip.from } }
  nextTick(() => {
    stage.value?.seek(0, { keepPlaying: false })
    stage.value?.toggle()
  })
}

function closePreview() {
  if (!preview.value) return
  stage.value?.pause()
  preview.value = null
  nextTick(() => stage.value?.seek(resumeAt.value, { keepPlaying: false }))
}

/** New shots go after the selected one, else after the one under the playhead (before everything on the intro). */
function insertIndex(): number {
  const clips = project.value.clips
  const at = clips.findIndex(c => c.id === selectedId.value)
  if (at >= 0) return at + 1
  const piece = pieceAt(pieces.value, playhead.value)
  if (piece?.kind === 'clip') return clips.findIndex(c => c.id === piece.clip!.id) + 1
  return piece?.kind === 'intro' ? 0 : clips.length
}

function insert(clips: ReelClip[]) {
  if (!clips.length) return
  const at = insertIndex()
  stage.value?.pause()
  preview.value = null
  edit((draft) => {
    draft.clips.splice(at, 0, ...clips)
  })
  selectedId.value = clips[0]!.id
  nextTick(() => goTo(clips[0]!.id))
}

/** Parks the playhead on a shot's first frame. */
function goTo(id: string) {
  const at = pieces.value.findIndex(p => p.clip?.id === id)
  if (at >= 0) stage.value?.goToPiece(at)
}

function addRally(idx: number) {
  const rally = derived.value?.rallyStates.find(s => s.idx === idx)
  if (rally) insert([clipFromRally(rally, breaks.value, { duration: sourceDuration.value })])
}

function seekFilm(seconds: number) {
  if (preview.value) closePreview()
  stage.value?.seek(seconds, { keepPlaying: false })
}

/** Cuts the shot under `at` (film seconds) in two, there. */
function split(at = playhead.value) {
  const piece = pieceAt(pieces.value, at)
  if (piece?.kind !== 'clip') return
  const halves = splitClip(piece.clip!, sourceTimeAt(piece, at))
  if (!halves) return
  edit((draft) => {
    draft.clips.splice(draft.clips.findIndex(c => c.id === piece.clip!.id), 1, ...halves)
  })
  if (selectedId.value === piece.clip!.id) selectedId.value = halves[1].id
  nextTick(() => stage.value?.seek(at, { keepPlaying: false }))
}

/** Q / W: drops the part of the shot before / after the playhead. */
function trimToPlayhead(edge: 'from' | 'to') {
  const piece = pieceAt(pieces.value, playhead.value)
  if (piece?.kind !== 'clip') return
  const next = trimClip(piece.clip!, edge, sourceTimeAt(piece, playhead.value), sourceDuration.value)
  updateClip(piece.clip!.id, { from: next.from, to: next.to })
  selectedId.value = piece.clip!.id
  if (edge === 'from') nextTick(() => goTo(piece.clip!.id))
}

function reorder(id: string, beforeId: string | null) {
  edit((draft) => {
    const at = draft.clips.findIndex(c => c.id === id)
    const [clip] = draft.clips.splice(at, 1)
    const before = beforeId ? draft.clips.findIndex(c => c.id === beforeId) : -1
    draft.clips.splice(before >= 0 ? before : draft.clips.length, 0, clip!)
  })
}

const clipboard = ref<ReelClip | null>(null)
function copyShot() {
  if (selected.value) clipboard.value = { ...selected.value }
}
function deleteShot() {
  if (!selectedId.value) return
  removeClip(selectedId.value)
  selectedId.value = null
}
function cutShot() {
  copyShot()
  deleteShot()
}
function pasteShot() {
  if (clipboard.value) insert([{ ...clipboard.value, id: clipId() }])
}
function duplicateShot() {
  if (selected.value) insert([{ ...selected.value, id: clipId() }])
}

/** ↑ / ↓: the previous / next shot's first frame, selected. */
function stepShot(delta: 1 | -1) {
  const clips = pieces.value.filter(p => p.kind === 'clip')
  const t = playhead.value
  const target = delta > 0 ? clips.find(p => p.startsAt > t + 0.01) : clips.filter(p => p.startsAt < t - 0.05).at(-1)
  if (!target) return
  selectedId.value = target.clip!.id
  goTo(target.clip!.id)
}

/** Slide mode (toolbar): dragging the selected shot moves its footage instead of the strip. */
const slideMode = ref(false)

/** Beat marks on the timeline, one every this many beats (0 = off); remembered on this device. */
const beatEvery = ref(0)
const lastEvery = ref(1)
onMounted(() => {
  beatEvery.value = Number(localStorage.getItem('reel-beat-every')) || 0
  lastEvery.value = Number(localStorage.getItem('reel-beat-last')) || 1
})
watch(beatEvery, (v) => {
  localStorage.setItem('reel-beat-every', String(v))
  if (v) localStorage.setItem('reel-beat-last', String((lastEvery.value = v)))
})
/** The tempo shown beside the switch: the selected song's, else the first measured one's. */
const bpm = computed(() => {
  const songs = music.songs.value
  const song = songs.find(s => s.id === selectedSongId.value) ?? songs.find(s => music.peaks.get(s.audioId)?.beat)
  const beat = song && music.peaks.get(song.audioId)?.beat
  return beat ? Math.round(beat.bpm) : null
})
const guide = ref<{ showModal: () => void } | null>(null)

onMounted(() => {
  if (!props.matchId) watch(source.cached, cached => cached && source.ensureProxy(), { immediate: true })
})

// Speed: presets, or a slider on a log scale (¼× … 4×) that records one undo step per drag.
const speedOpen = ref(false)
let sliding = false
function setSpeed(value: number, record = true) {
  if (!selectedId.value) return
  updateClip(selectedId.value, { speed: Math.round(value * 100) / 100 }, { record })
}
function stepSpeed(delta: 1 | -1) {
  const now = selected.value?.speed ?? 1
  const at = SPEEDS.findIndex(s => s >= now - 1e-6)
  const next = SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, (at < 0 ? SPEEDS.length - 1 : at) + delta))]
  if (next) setSpeed(next)
}
function onSpeedSlide(event: Event) {
  setSpeed(2 ** Number((event.target as HTMLInputElement).value), !sliding)
  sliding = true
}

// ── Thumbnail ───────────────────────────────────────────────────────────────

/** The YouTube editor's thumbnail: HIGHLIGHTS for Highlights, no word on a Short's cover; the template follows the match type. */
const thumbDefaults = computed(() => (info.value && family.value ? defaultThumbnailLines(info.value, family.value.id) : ['', '']))
const thumbLines = computed(() => [0, 1]
  .filter(i => project.value.thumbnail.show[i])
  .map(i => (project.value.thumbnail.lines[i] ?? thumbDefaults.value[i]!).toUpperCase())
  .filter(Boolean))
const thumbTemplate = computed(() => family.value?.template ?? FAMILIES.jeux_libres.template)

function patchThumbnail(change: Partial<ReelProject['thumbnail']>) {
  patch({ thumbnail: { ...project.value.thumbnail, ...change } })
}

function thumbLine(i: 0 | 1, value: string) {
  const lines = [...project.value.thumbnail.lines] as ReelProject['thumbnail']['lines']
  lines[i] = value || null
  patchThumbnail({ lines })
}

function thumbShow(i: 0 | 1, value: boolean) {
  const show = [...project.value.thumbnail.show] as ReelProject['thumbnail']['show']
  show[i] = value
  patchThumbnail({ show })
}

// ── Upload text ─────────────────────────────────────────────────────────────

/** Like the YouTube editor: generated from the match, overridable; the title is the project name. */
const generatedName = computed(() => (info.value && family.value ? clipTitle(info.value, family.value.id, format.value) : ''))
// "Match complet" is the edited YouTube version, not the raw: the pipeline
// uploads it first and fills the link again at upload time.
const { data: editedVideoId } = await useAsyncData(`clip-edited-${matchId}`, async () => {
  const { data } = await client.from('matches').select('youtube_video_id')
    .eq('source_match_id', matchId).eq('video_kind', 'match').not('youtube_video_id', 'is', null).limit(1)
  return data?.[0]?.youtube_video_id ?? null
})
const generatedDescription = computed(() => {
  if (!info.value || !family.value || !derived.value) return ''
  const result = matchResult(derived.value)
  return clipDescription(info.value, family.value.id, format.value, {
    setScores: result.sets,
    winner: result.winner === null ? null : (result.winner - 1) as 0 | 1,
    matchUrl: `${SITE_URL}/matches/${matchId}`,
    videoId: editedVideoId.value ?? null,
  })
})
const description = computed(() => project.value.description ?? generatedDescription.value)
const copied = ref<string | null>(null)
async function copy(what: 'title' | 'description') {
  await navigator.clipboard.writeText(what === 'title' ? project.value.name : description.value)
  copied.value = what
  setTimeout(() => (copied.value = null), 1500)
}

// ── Music ───────────────────────────────────────────────────────────────────

/** The selected music track (a song lane on the timeline); exclusive with a selected shot. */
const selectedSongId = ref<string | null>(null)
const selectedSong = computed(() => music.songs.value.find(s => s.id === selectedSongId.value) ?? null)
watch(selectedId, id => id && (selectedSongId.value = null))
watch(selectedSongId, id => id && (selectedId.value = null))
watch(() => selectedId.value ?? selectedSongId.value, (id) => {
  if (!id) slideMode.value = false
})

function patchSong(id: string, change: Partial<ReelSong>, record = true) {
  edit((draft) => {
    const song = draft.songs?.find(s => s.id === id)
    if (song) Object.assign(song, change)
  }, { record })
}

function removeSong(id: string) {
  edit((draft) => {
    draft.songs = (draft.songs ?? []).filter(s => s.id !== id)
  })
  if (selectedSongId.value === id) selectedSongId.value = null
}

async function addSong(from: { url?: string, file?: File }) {
  const at = playhead.value >= filmSeconds.value - 0.5 ? 0 : playhead.value
  const id = from.file ? await music.importFile(from.file, at, filmSeconds.value) : await music.importUrl(from.url!, at, filmSeconds.value)
  if (id) selectedSongId.value = id
}

// The footage's sound under the shots: the import's, else the match file's (on this host).
watch(() => imported.value?.id ?? (source.cached.value ? project.value.videoId : null), () => {
  music.loadSound(imported.value ? `import/${imported.value.id}` : source.cached.value && project.value.videoId ? `source/${project.value.videoId}` : null)
}, { immediate: true })

// ── Scoreboard ──────────────────────────────────────────────────────────────

/** The full video's board, read off the tagged match at a source second. */
const boardAtSecond = computed(() => {
  const d = derived.value
  // An imported edit's seconds are not the match's: no board can be read off them.
  return d && d.rallyStates.length && !imported.value ? (seconds: number) => boardAt(d, seconds) : null
})

/**
 * Where the board changes inside each clip, for the render: the distinct
 * boards once, and per clip the seconds (after its `from`) each one starts.
 */
function withBoards(): { project: ReelProject, boards: BoardState[] } {
  const d = derived.value
  if (!d || !showsScoreboard(project.value) || imported.value) return { project: project.value, boards: [] }
  const boards: BoardState[] = []
  const index = new Map<string, number>()
  const clips = project.value.clips.map(clip => ({
    ...clip,
    marks: boardChanges(d, clip.from, clip.to).map((m) => {
      const key = boardKey(m.board)
      if (!index.has(key)) {
        index.set(key, boards.length)
        boards.push(m.board)
      }
      return { at: m.at - clip.from, board: index.get(key)! }
    }),
  }))
  return { project: { ...project.value, clips }, boards }
}

// ── Render ──────────────────────────────────────────────────────────────────

const renderUrl = ref<string | null>(null)
const renderError = ref<string | null>(null)

/** A new edit invalidates the last export; nothing else should clear it. */
watch(() => JSON.stringify(project.value), () => {
  renderUrl.value = null
})

const kind = computed(() => (props.orientation === 'landscape' ? 'highlights' : 'shorts') as 'highlights' | 'shorts')
const outUrl = (name: string) => `/api/reel/media/out/${name}?download=1&name=${encodeURIComponent(projectFileName(project.value, 'mp4'))}`

// Back on the editor while a render started earlier is still running: follow it.
onMounted(() => {
  const pending = pendingRender(matchId, kind.value)
  if (!pending?.jobId) return
  renderJob.watch({ id: pending.jobId, kind: 'render', state: 'running', progress: null, message: '', error: null, result: null })
    .then(() => (renderUrl.value = pending.kit.out ? outUrl(pending.kit.out) : null))
    .catch(() => {})
})

async function render(height?: ReelProject['output']['height']) {
  renderError.value = null
  try {
    if (!imported.value) await source.upload()
    const body = withBoards()
    if (height) body.project = { ...body.project, output: { ...body.project.output, height } }
    const started = await $fetch<{ ready: boolean, name: string, job: ReelJob | null }>(
      '/api/reel/render',
      { method: 'POST', body: { ...body, brand: videoOnly.value ? null : brand.value, blank: videoOnly.value ? bookends.value : null } },
    )
    // What follows the render (where the raw footage lands, read by the linked
    // video; the upload folder) is finished by the render ledger, even if this
    // page is left before the render ends.
    trackRender({
      matchId,
      kind: kind.value,
      jobId: started.ready ? null : started.job?.id ?? null,
      pieces: clipEditMap(pieces.value),
      kit: {
        title: project.value.name,
        description: description.value,
        out: started.name,
        thumb: {
          template: thumbTemplate.value,
          lines: thumbLines.value,
          colour: family.value?.colour ?? '#cb2543',
          highlights: props.orientation === 'landscape' ? 'HIGHLIGHTS' : '',
          vertical: orientation.value === 'portrait',
          tag: family.value?.label.toUpperCase() ?? '',
        },
      },
    })
    if (!started.ready && started.job) await renderJob.watch(started.job)
    renderUrl.value = outUrl(started.name)
  }
  catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    renderError.value = (cause as { statusMessage?: string })?.statusMessage ?? message
  }
}

// The pipeline mounts the editor out of sight and renders through it.
defineExpose({
  ready: computed(() => !!brand.value && !drawing.value && project.value.clips.length > 0 && source.precise.value),
  progress: renderJob.progress,
  message: computed(() => renderJob.job.value?.message ?? ''),
  async run(height: ReelProject['output']['height']) {
    await render(height)
    if (renderError.value) throw new Error(renderError.value)
  },
})

async function onOpenProject(file: File) {
  await openFile(file)
  selectedId.value = null
  selectedSongId.value = null
}

// ── Keyboard ────────────────────────────────────────────────────────────────

function typing(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null
  return !!target
    && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)
}

function onKeydown(event: KeyboardEvent) {
  if (typing(event)) return
  const mod = event.ctrlKey || event.metaKey
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
  const handled = () => event.preventDefault()

  if (mod) {
    if (key === 'z') { handled(); if (event.shiftKey) redo(); else undo() }
    else if (key === 'y') { handled(); redo() }
    // Copy/cut only when no text is selected on the page, so normal copying still works.
    else if ((key === 'c' || key === 'x') && selected.value && !String(window.getSelection() ?? '')) { handled(); if (key === 'c') copyShot(); else cutShot() }
    else if (key === 'v' && clipboard.value) { handled(); pasteShot() }
    else if (key === 'd' && selected.value) { handled(); duplicateShot() }
    return
  }

  if (key === ' ') { handled(); stage.value?.toggle() }
  else if (key === 'Escape') {
    if (preview.value) closePreview()
    else if (slideMode.value) slideMode.value = false
    else if (selectedSongId.value) selectedSongId.value = null
    else if (speedOpen.value) speedOpen.value = false
    else selectedId.value = null
  }
  else if (key === 'Enter' && preview.value) { handled(); addRally(preview.value.idx) }
  else if (key === 'ArrowLeft' || key === 'ArrowRight') {
    handled()
    const sign = key === 'ArrowLeft' ? -1 : 1
    // A selected song: nudge it a frame (1/60 s; Shift 0.1 s) to line a beat up on a hit.
    if (event.altKey && selectedSong.value) patchSong(selectedSong.value.id, { at: Math.max(0, Math.round((selectedSong.value.at + sign * (event.shiftKey ? 0.1 : 1 / 60)) * 1000) / 1000) })
    else if (event.altKey && selectedId.value) moveClip(selectedId.value, sign)
    else seekFilm(playhead.value + sign * (event.shiftKey ? 1 : 0.1))
  }
  else if (key === 'ArrowUp' || key === 'ArrowDown') { handled(); stepShot(key === 'ArrowUp' ? -1 : 1) }
  else if (key === 'Home') seekFilm(0)
  else if (key === 'End') seekFilm(filmSeconds.value)
  else if (key === 's' || key === 'b') split()
  else if (key === 'q') trimToPlayhead('from')
  else if (key === 'w') trimToPlayhead('to')
  else if (key === 'Delete' || key === 'Backspace') {
    handled()
    if (selectedSongId.value) removeSong(selectedSongId.value)
    else deleteShot()
  }
  else if (key === '?') guide.value?.showModal()
  else if (key === '[' || key === ']') stepSpeed(key === '[' ? -1 : 1)
  else if (key === '=' || key === '+') timelineEl.value?.zoomBy(1.4)
  else if (key === '-') timelineEl.value?.zoomBy(1 / 1.4)
}

// The pipeline mounts this editor out of sight: no keys there.
onMounted(() => props.matchId || window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

watch(tab, (next) => {
  if (next === 'export') refreshCapabilities()
})

const TABS = [
  { id: 'clips', icon: Scissors },
  { id: 'music', icon: Music },
  { id: 'look', icon: Sparkles },
  { id: 'thumbnail', icon: ImageIcon },
  { id: 'export', icon: Sliders },
] as const

function clock(seconds: number, tenths = false) {
  if (tenths) {
    const whole = Math.max(0, seconds)
    const m = Math.floor(whole / 60)
    const rest = whole - m * 60
    return `${m}:${rest < 10 ? '0' : ''}${rest.toFixed(1)}`
  }
  const whole = Math.max(0, Math.round(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

useSeoMeta({
  title: () => format.value,
  description: () => t('reel.lede'),
})
</script>

<template>
  <div>
    <template v-if="bundle?.match">
      <AdminToolHeader :icon="orientation === 'landscape' ? Sparkles : Smartphone">
        <template #title>
          <input
            :value="project.name"
            type="text"
            class="w-full truncate border-none bg-transparent p-0 font-display text-2xl font-bold uppercase leading-tight tracking-tight text-ink outline-none focus-visible:text-accent sm:text-3xl"
            :aria-label="$t('reel.projectName')"
            maxlength="120"
            @input="patch({ name: ($event.target as HTMLInputElement).value })"
          >
        </template>
        <template #actions>
          <div v-if="props.orientation === 'portrait'" class="flex rounded-lg border border-line p-0.5" role="group" aria-label="Format">
            <button
              v-for="opt in ([{ v: 'portrait', label: 'Portrait', icon: Smartphone, title: 'Vertical Short, with the Badminton Records intro, frame and outro' }, { v: 'landscape', label: 'Landscape', icon: MonitorPlay, title: 'Widescreen, the match video only' }] as const)"
              :key="opt.v"
              type="button"
              class="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors duration-150"
              :class="orientation === opt.v ? 'bg-panel-strong text-ink' : 'text-ink-subtle hover:text-ink'"
              :aria-pressed="orientation === opt.v"
              :title="opt.title"
              @click="setFormat(opt.v)"
            >
              <component :is="opt.icon" :size="13" aria-hidden="true" /> {{ opt.label }}
            </button>
          </div>
          <p class="flex items-center gap-2 font-mono text-xs tabular-nums text-ink-muted">
            <span>{{ $t('reel.clipCount', { n: clipPieces.length }) }}</span>
            <span aria-hidden="true">·</span>
            <span data-testid="reel-duration">{{ clock(filmSeconds) }}</span>
          </p>
          <button type="button" class="btn btn-sm btn-ghost" :disabled="!canUndo" @click="undo()">
            <Undo2 :size="14" aria-hidden="true" /> Undo
          </button>
          <button type="button" class="btn btn-sm btn-ghost" :disabled="!canRedo" @click="redo()">
            <Redo2 :size="14" aria-hidden="true" /> Redo
          </button>
          <button type="button" class="btn btn-sm btn-ghost" title="Start this film over (undoable)" @click="resetFilm">
            <RotateCcw :size="14" aria-hidden="true" /> Reset
          </button>
        </template>
      </AdminToolHeader>

      <div class="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(30rem,42rem)]">
        <!-- Sticky under the header and match nav: the picture stays in view while the shot list scrolls. -->
        <div class="min-w-0 lg:sticky lg:top-32 lg:z-10 lg:self-start">
          <ReelStage
            ref="stage"
            :pieces="stagePieces"
            :project="project"
            :source-url="footageUrl"
            :video-id="project.videoId"
            :songs="music.songs.value"
            :intro-url="videoOnly ? '/blank.mp4' : media('brand', drawn?.intro)"
            :outro-url="videoOnly ? '/blank.mp4' : media('brand', drawn?.outro)"
            :frame-url="orientation === 'portrait' ? media('brand', drawn?.frame) : null"
            :board-at="videoOnly ? undefined : boardAtSecond"
            :sides="[brand?.outro.s1 ?? '', brand?.outro.s2 ?? '']"
            :colour="family?.colour"
            :bare="Boolean(preview)"
          />

          <!-- The edit bar (Edits' bottom toolbar): verbs on the selected shot, split at the playhead. -->
          <div class="mt-3 flex flex-wrap items-center gap-1" role="toolbar" aria-label="Edit">
            <button type="button" class="tool" :aria-label="stage?.playing ? $t('reel.pause') : $t('reel.play')" title="Play / pause (Space)" @click="stage?.toggle()">
              <component :is="stage?.playing ? Pause : Play" :size="15" aria-hidden="true" />
            </button>
            <p class="mr-2 font-mono text-xs tabular-nums text-ink-muted">
              {{ clock(playhead, true) }} <span class="text-ink-subtle">/ {{ clock(filmSeconds, true) }}</span>
            </p>
            <button type="button" class="tool" title="Split at the playhead (S, or double-click the shot)" @click="split()">
              <SquareSplitHorizontal :size="15" aria-hidden="true" /> Split
            </button>
            <button type="button" class="tool" :class="speedOpen ? 'tool-on' : ''" :disabled="!selected" title="Speed ([ and ] step it)" @click="speedOpen = !speedOpen">
              <Gauge :size="15" aria-hidden="true" /> {{ selected && selected.speed !== 1 ? `${selected.speed}×` : 'Speed' }}
            </button>
            <button type="button" class="tool" :class="slideMode ? 'tool-on' : ''" :disabled="!selected && !selectedSong" :aria-pressed="slideMode" title="Slide: drag the selected shot to pick another moment of the match, same length (Esc leaves)" @click="slideMode = !slideMode">
              <MoveHorizontal :size="15" aria-hidden="true" /> Slide
            </button>
            <button type="button" class="tool" :disabled="!selected" title="Cut (Ctrl+X)" @click="cutShot">
              <Scissors :size="15" aria-hidden="true" />
            </button>
            <button type="button" class="tool" :disabled="!selected" title="Copy (Ctrl+C)" @click="copyShot">
              <Copy :size="15" aria-hidden="true" />
            </button>
            <button type="button" class="tool" :disabled="!clipboard" title="Paste after the selected shot (Ctrl+V)" @click="pasteShot">
              <ClipboardPaste :size="15" aria-hidden="true" />
            </button>
            <button type="button" class="tool" :disabled="!selected" title="Duplicate (Ctrl+D)" @click="duplicateShot">
              <CopyPlus :size="15" aria-hidden="true" />
            </button>
            <button type="button" class="tool hover:!text-red-400" :disabled="!selected" title="Delete (Del)" @click="deleteShot">
              <Trash2 :size="15" aria-hidden="true" />
            </button>
            <span class="ml-auto" />
            <button
              type="button"
              class="tool"
              :class="beatEvery ? 'tool-on' : ''"
              :disabled="!music.songs.value.length"
              :aria-pressed="Boolean(beatEvery)"
              title="Beat marks on the timeline: a shot's end snaps to them"
              @click="beatEvery = beatEvery ? 0 : lastEvery"
            >
              <Metronome :size="15" aria-hidden="true" /> {{ beatEvery && bpm ? `${bpm} BPM` : 'Beats' }}
            </button>
            <div v-if="beatEvery" class="flex rounded-lg border border-line p-0.5" role="group" aria-label="Beat marks">
              <button
                v-for="d in BEAT_DIVISIONS"
                :key="d.every"
                type="button"
                class="rounded-md px-2 py-0.5 font-mono text-[0.6875rem] transition-colors duration-150"
                :class="beatEvery === d.every ? 'bg-panel-strong text-ink' : 'text-ink-subtle hover:text-ink'"
                :aria-pressed="beatEvery === d.every"
                :title="d.every >= 1 ? `A mark every ${d.every === 1 ? 'beat' : `${d.every} beats`}` : 'A mark every half beat'"
                @click="beatEvery = d.every"
              >{{ d.label }}</button>
            </div>
            <button type="button" class="tool" title="Zoom out (−, Ctrl+wheel)" @click="timelineEl?.zoomBy(1 / 1.4)">
              <ZoomOut :size="15" aria-hidden="true" />
            </button>
            <button type="button" class="tool" title="Zoom in (+, Ctrl+wheel)" @click="timelineEl?.zoomBy(1.4)">
              <ZoomIn :size="15" aria-hidden="true" />
            </button>
          </div>

          <div v-if="speedOpen && selected" class="mt-2 flex flex-wrap items-center gap-1 rounded-xl border border-line bg-panel p-2">
            <button
              v-for="s in SPEEDS"
              :key="s"
              type="button"
              class="rounded-md px-2 py-1 font-mono text-xs tabular-nums transition-colors"
              :class="selected.speed === s ? 'bg-brand text-on-brand' : 'text-ink-muted hover:bg-accent-soft hover:text-ink'"
              @click="setSpeed(s)"
            >
              {{ s }}×
            </button>
            <input
              type="range"
              min="-2"
              max="2"
              step="0.05"
              class="ml-2 min-w-32 flex-1 accent-[var(--ui-accent)]"
              :value="Math.log2(selected.speed)"
              aria-label="Speed"
              @input="onSpeedSlide"
              @change="sliding = false"
            >
            <span class="w-12 text-right font-mono text-xs tabular-nums text-ink">{{ selected.speed }}×</span>
          </div>

          <ReelTimeline
            ref="timelineEl"
            class="mt-2"
            :pieces="pieces"
            :position="playhead"
            :selected-id="selectedId"
            :source-url="footageUrl"
            :source-duration="sourceDuration"
            :previewing="Boolean(preview)"
            :slide="slideMode"
            :songs="music.songs.value"
            :song-peaks="music.peaks"
            :sound-peaks="music.soundPeaks.value"
            :sound-volume="project.output.matchAudio"
            :selected-song-id="selectedSongId"
            :beat-every="beatEvery"
            @select-song="id => (selectedSongId = id)"
            @song-change="patchSong"
            @seek="seekFilm"
            @pause="stage?.pause()"
            @select="id => { selectedId = id; if (!id) selectedSongId = null }"
            @split="split"
            @change="(id, change, record) => updateClip(id, change, { record })"
            @reorder="reorder"
          />

          <p v-if="preview" class="mt-2 text-xs text-ink-muted">
            Watching a rally · <kbd>Enter</kbd> adds it after {{ selected ? 'the selected shot' : 'the shot under the playhead' }} · <kbd>Esc</kbd> back to the film
          </p>
          <p v-else-if="source.proxyProgress.value !== null" class="mt-2 text-[0.6875rem] text-ink-subtle">
            Making the fast preview copy · {{ Math.round(source.proxyProgress.value * 100) }}% — the preview plays from the 4K file until then, with stalls
          </p>

          <p class="mt-2 text-[0.6875rem] leading-relaxed text-ink-subtle">
            {{ $t('reel.previewNote') }}
          </p>
        </div>

        <!-- The panels. One column on a desktop, a tab strip on a phone —
             the same four panels either way. -->
        <div class="min-w-0">
          <AdminToolTabs v-model="tab" :tabs="TABS.map(e => ({ ...e, label: $t(`reel.tabs.${e.id}`) }))" />

          <div class="mt-4">
            <!-- The bookends open the Shots tab: they are the first and last shot. -->
            <div v-if="tab === 'clips'">
            <button type="button" class="btn btn-sm btn-ghost mb-3 w-full" @click="guide?.showModal()">
              <Keyboard :size="14" aria-hidden="true" /> How to edit · mouse and keys <kbd class="ml-1 font-mono text-[0.625rem] text-ink-subtle">?</kbd>
            </button>
            <ReelGuide ref="guide" />
            <div class="mb-4 grid grid-cols-4 gap-1 rounded-xl border border-line bg-bg-deep p-1" role="group" :aria-label="$t('reel.bookends')">
              <template v-for="b in ['intro', 'outro'] as const" :key="b">
                <button
                  type="button"
                  class="min-h-8 rounded-lg px-2.5 font-display text-[0.6875rem] font-semibold uppercase tracking-[0.08em] transition-colors duration-200"
                  :class="project[b] ? 'bg-brand text-on-brand' : 'text-ink-muted hover:text-ink'"
                  :aria-pressed="project[b]"
                  :title="drawn || videoOnly ? undefined : (drawing ? $t('reel.bookendDrawing') : $t('reel.bookendHint'))"
                  @click="patch({ [b]: !project[b] })"
                >
                  {{ $t(`reel.${b}`) }}
                </button>
                <!-- The match card in the intro, the result in the outro. -->
                <button
                  type="button"
                  class="min-h-8 rounded-lg px-2 font-display text-[0.625rem] font-semibold uppercase tracking-[0.08em] transition-colors duration-200 disabled:opacity-40"
                  :class="details[b] ? 'bg-brand/25 text-ink' : 'text-ink-subtle hover:text-ink'"
                  :aria-pressed="details[b]"
                  :disabled="!project[b]"
                  @click="toggleDetails(b)"
                >
                  + {{ $t(`reel.${b}Details`) }}
                </button>
              </template>
            </div>
              <ReelClipsPanel
                :clips="project.clips"
                :selected="selected"
                :derived="derived"
                :breaks="breaks"
                :preview-idx="preview?.idx ?? null"
                :imported="imported"
                :importing="importing"
                :import-error="importError"
                @import="importEdit"
                @leave-import="leaveImport"
                @patch="change => selectedId && updateClip(selectedId, change)"
                @rebuild="rebuild"
                @preview="previewRally"
                @add-rally="addRally"
                @sort="sortClips"
              />
            </div>

            <ReelMusicPanel
              v-else-if="tab === 'music'"
              :songs="music.songs.value"
              :selected="selectedSong"
              :film="filmSeconds"
              :playhead="playhead"
              :can-download="caps?.download ?? false"
              :importing="music.importing.value"
              :progress="music.progress.value"
              :error="music.error.value"
              :sound-volume="project.output.matchAudio"
              @import-url="url => addSong({ url })"
              @import-file="file => addSong({ file })"
              @select="id => (selectedSongId = id)"
              @patch="change => selectedSongId && patchSong(selectedSongId, change)"
              @remove="selectedSongId && removeSong(selectedSongId)"
              @auto-fit="selectedSongId && music.autoFit(selectedSongId, filmSeconds)"
              @sound-volume="value => patch({ output: { ...project.output, matchAudio: value } })"
              :brand-volume="project.output.brandAudio ?? 1"
              @brand-volume="value => patch({ output: { ...project.output, brandAudio: value } })"
            />

            <ReelLookPanel
              v-else-if="tab === 'look'"
              :project="project"
              :drawn="Boolean(drawn)"
              :drawing="drawing"
              :video-only="videoOnly"
              @patch="(change: Partial<ReelProject>) => patch(change)"
            />

            <div v-else-if="tab === 'thumbnail'" class="flex flex-col gap-4">
              <PublishThumbnailCanvas
                :template="thumbTemplate"
                :lines="thumbLines"
                :colour="family?.colour ?? '#cb2543'"
                :match-id="matchId"
                :file-stem="`clip-thumbnail-${matchId.slice(0, 8)}`"
                :highlights="props.orientation === 'landscape' ? 'HIGHLIGHTS' : ''"
                :saveable="false"
                :vertical="orientation === 'portrait'"
                :tag="family?.label.toUpperCase() ?? ''"
              />
              <div v-for="i in [0, 1] as const" :key="i">
                <label class="flex items-center gap-2">
                  <input :checked="project.thumbnail.show[i]" type="checkbox" class="accent-[var(--ui-accent)]" @change="thumbShow(i, ($event.target as HTMLInputElement).checked)">
                  <span class="label">Band {{ i + 1 }}</span>
                </label>
                <input
                  :value="project.thumbnail.lines[i] ?? ''"
                  :placeholder="thumbDefaults[i]"
                  class="field mt-2 uppercase"
                  @input="thumbLine(i, ($event.target as HTMLInputElement).value)"
                >
              </div>

              <label class="mt-2 block">
                <span class="label flex items-center justify-between">Title <span class="font-mono">{{ project.name.length }}/100</span></span>
                <input :value="project.name" maxlength="100" class="field mt-2" @input="patch({ name: ($event.target as HTMLInputElement).value })">
              </label>
              <div class="flex gap-2">
                <button type="button" class="btn btn-sm btn-ghost" @click="copy('title')"><Copy :size="14" aria-hidden="true" /> {{ copied === 'title' ? 'Copied' : 'Copy title' }}</button>
                <button v-if="project.name !== generatedName" type="button" class="btn btn-sm btn-ghost" @click="patch({ name: generatedName })"><RotateCcw :size="14" aria-hidden="true" /> Generated</button>
              </div>
              <label class="block">
                <span class="label">Description</span>
                <textarea :value="description" rows="14" class="field mt-2 font-mono text-xs" @input="patch({ description: ($event.target as HTMLTextAreaElement).value })" />
              </label>
              <div class="flex gap-2">
                <button type="button" class="btn btn-sm btn-ghost" @click="copy('description')"><Copy :size="14" aria-hidden="true" /> {{ copied === 'description' ? 'Copied' : 'Copy description' }}</button>
                <button v-if="project.description !== null" type="button" class="btn btn-sm btn-ghost" @click="patch({ description: null })"><RotateCcw :size="14" aria-hidden="true" /> Generated</button>
              </div>
            </div>

            <ReelExportPanel
              v-else
              :source="source"
              :output="project.output"
              @output="change => patch({ output: { ...project.output, ...change } })"
              :caps="caps"
              :mode="imported ? 'cached' : source.mode.value"
              :source-duration="sourceDuration"
              :downloading="source.downloading.value"
              :download-progress="source.progress.value"
              :source-error="source.error.value"
              :rendering="renderJob.running.value || source.uploading.value"
              :render-progress="renderJob.progress.value"
              :render-error="renderError"
              :render-url="renderUrl"
              :render-seconds="filmSeconds"
              :can-render="canRender"
              :clip-count="clipPieces.length"
              @attach="source.attach"
              @fetch-source="source.fetchSource()"
              @forget="source.forget()"
              @render="render()"
              @save="saveProject"
              @open="onOpenProject"
            />
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.tool {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  min-height: 2.25rem;
  padding: 0 0.625rem;
  border-radius: 0.5rem;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--ui-ink-muted, currentColor);
  transition: background-color 150ms, color 150ms;
}
.tool:hover:not(:disabled) { background: var(--ui-accent-soft, rgb(255 255 255 / 0.06)); color: var(--ui-ink, currentColor); }
.tool:disabled { opacity: 0.35; cursor: default; }
.tool-on { background: var(--ui-accent-soft, rgb(255 255 255 / 0.06)); color: var(--ui-accent, currentColor); }
</style>

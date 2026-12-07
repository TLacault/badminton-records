<script setup lang="ts">
import type { KeybindActionId } from '~/composables/useKeybinds'
import type { Database } from '~/types/database.types'
import type { BreakInput, MatchConfig, MatchFormat, RallyInput, Side, Slot } from '~~/shared/badminton'
import type { PlayerInfoSource } from '~/utils/players'
import { Redo2, RotateCcw, Tag, Undo2 } from '@lucide/vue'
import { currentRallyAt } from '~~/shared/badminton'
import { clubName } from '~~/shared/publish'

// `wide` drops the admin layout's max-width: tagging wants every pixel it can
// get for the point list.
definePageMeta({ middleware: 'admin', layout: 'admin', wide: true, matchTool: 'tag', pageTransition: false })

const route = useRoute()
const matchId = route.params.id as string
const client = useSupabaseClient<Database>()

const { data: bundle } = await useAsyncData(`tag-${matchId}`, async () => {
  const [match, participants, rallies, setStarts, breaks] = await Promise.all([
    client.from('matches').select('*, match_types(label)').eq('id', matchId).maybeSingle(),
    client.from('match_players')
      .select('slot, player_id, players(*)')
      .eq('match_id', matchId),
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

const match = computed(() => bundle.value?.match ?? null)

type RosterRow = PlayerInfoSource & { first_name: string, last_name: string }

const names = computed<Record<number, string>>(() => {
  const out: Record<number, string> = {}
  for (const p of bundle.value?.participants ?? []) {
    const player = p.players as RosterRow | null
    out[p.slot] = player ? `${player.first_name} ${player.last_name}` : `Slot ${p.slot}`
  }
  return out
})

const slotToPlayerId = computed<Record<number, string>>(() => {
  const out: Record<number, string> = {}
  for (const p of bundle.value?.participants ?? []) out[p.slot] = p.player_id
  return out
})

/** First names only, for the scoreboard and the side columns. */
const sideLabels = computed<Record<number, string>>(() => {
  const first = (slot: number) => names.value[slot]?.split(' ')[0]
  const side = (a: number, b: number, fallback: string) => {
    const both = [first(a), first(b)].filter(Boolean)
    return both.length ? both.join(' & ') : fallback
  }
  return { 1: side(1, 2, 'Us'), 2: side(3, 4, 'Opponents') }
})

/** Club per slot, for the acronym tags on the scoreboard. */
const clubs = computed<Record<number, string | null>>(() => {
  const out: Record<number, string | null> = {}
  for (const p of bundle.value?.participants ?? []) {
    out[p.slot] = clubName((p.players as RosterRow | null)?.club) || null
  }
  return out
})

/** Roster rows by id, for the personal details in the match panel. */
const playerRows = computed<Record<string, PlayerInfoSource>>(() => {
  const out: Record<string, PlayerInfoSource> = {}
  for (const p of bundle.value?.participants ?? []) {
    const player = p.players as RosterRow | null
    if (player) out[p.player_id] = player
  }
  return out
})

const config = computed<MatchConfig>(() => ({
  format: (match.value?.format ?? 'doubles') as MatchConfig['format'],
  rules: {
    bestOf: match.value?.best_of ?? 3,
    pointsToWin: match.value?.points_to_win ?? 21,
    winBy: match.value?.win_by ?? 2,
    pointsCap: match.value?.points_cap ?? 30,
  },
  initialServerSide: (match.value?.initial_server_side ?? null) as Side | null,
  side1RightCourtSlot: (match.value?.side1_right_court_slot ?? null) as Slot | null,
  side2RightCourtSlot: (match.value?.side2_right_court_slot ?? null) as Slot | null,
  setStarts: (bundle.value?.setStarts ?? []).map(g => ({
    setNumber: g.set_number,
    serverSlot: g.server_slot as Slot | null,
    side1RightCourtSlot: g.side1_right_court_slot as Slot | null,
    side2RightCourtSlot: g.side2_right_court_slot as Slot | null,
  })),
}))

const initialRallies: RallyInput[] = (bundle.value?.rallies ?? []).map(r => ({
  idx: r.idx,
  winnerSide: r.winner_side as Side | null,
  isLet: r.is_let,
  isHighlight: r.is_highlight,
  scoredByPlayerId: r.scored_by_player_id,
  endedAtSeconds: Number(r.ended_at_seconds),
}))

const initialBreaks: BreakInput[] = (bundle.value?.breaks ?? []).map(b => ({
  idx: b.idx,
  startsAtSeconds: Number(b.starts_at_seconds),
  endsAtSeconds: b.ends_at_seconds === null ? null : Number(b.ends_at_seconds),
}))

const session = useTaggingSession(matchId, config, initialRallies, initialBreaks)

/**
 * Tagging progress is derived from the rally log, never tracked by hand: the
 * first point recorded makes the match `in_progress`, and it turns `tagged` the
 * moment the scoring engine says a side has won the sets it needed — two of
 * three, three of five, whatever the match's own rules say.
 *
 * `untagged` is a starting state, not one a match returns to. Undoing back to
 * an empty log, or wiping the match with Reset, leaves it `in_progress`: the
 * edit is under way, it just has nothing to show yet. Anything else would flip
 * the public chip off and on as the admin works.
 */
const taggingStatus = computed<'untagged' | 'in_progress' | 'tagged'>(() => {
  if (session.derived.value.complete) return 'tagged'
  if (session.rallies.value.length) return 'in_progress'
  return match.value?.tagging_status === 'untagged' ? 'untagged' : 'in_progress'
})

async function persistTaggingStatus(next: string) {
  await client.from('matches').update({ tagging_status: next }).eq('id', matchId)
  if (bundle.value?.match) bundle.value.match.tagging_status = next
}

// Reconcile once on open — the 0004 backfill guessed, and this is where the
// guess gets corrected — then follow every change for the rest of the session.
onMounted(() => {
  if (match.value && match.value.tagging_status !== taggingStatus.value) {
    persistTaggingStatus(taggingStatus.value)
  }
})
watch(taggingStatus, next => persistTaggingStatus(next))

// defineExpose wraps its object in proxyRefs, so currentTime/duration read as
// plain values here while staying reactive.
const stage = ref<{
  getTime: () => number
  toggle: () => void
  seekBy: (d: number) => void
  seekTo: (s: number) => void
  play: () => void
  pause: () => void
  changeVolume: (delta: number) => number
  setVolume: (level: number) => number
  toggleMute: () => void
  volume: number
  muted: boolean
  stepRate: (direction: 1 | -1) => number
  setRate: (rate: number) => number
  toggleFullscreen: () => void
  wake: () => void
  enterNativeMode: () => void
  armBoost: () => void
  releaseBoost: () => boolean
  currentTime: number
  duration: number
  isPlaying: boolean
  rate: number
  rates: number[]
} | null>(null)

/** Timeline clicks resume playback: you clicked because you want to watch it. */
function seekAndPlay(seconds: number) {
  stage.value?.seekTo(seconds)
  stage.value?.play()
}

const currentTime = computed(() => stage.value?.currentTime ?? 0)
const duration = computed(() => stage.value?.duration ?? 0)
const playback = useMatchPlayback(session.derived, currentTime)

/**
 * The point being watched — the one the list highlights and the one every
 * editing key acts on. Past the last point recorded, which is where tagging
 * live always sits, that is the last point recorded.
 */
const currentRallyIdx = computed(() => playback.value.rally?.idx ?? null)

const { actionFor } = useKeybinds()

const scoreboard = useScoreboardMode()
const timeline = usePlayerTimeline()
const nav = useMatchNavigation(
  computed(() => session.derived.value),
  computed(() => session.breaks.value),
  currentTime,
)
const playerKeys = usePlayerKeys({
  toggle: () => stage.value?.toggle(),
  pause: () => stage.value?.pause(),
  seekBy: delta => stage.value?.seekBy(delta),
  seekTo: seconds => seekAndPlay(seconds),
  changeVolume: delta => stage.value?.changeVolume(delta) ?? 0,
  stepRate: direction => stage.value?.stepRate(direction) ?? 1,
  toggleFullscreen: () => stage.value?.toggleFullscreen(),
  holdBoost: () => stage.value?.armBoost(),
  releaseBoost: () => stage.value?.releaseBoost() ?? false,
  jump: {
    prevPoint: nav.prevPoint,
    nextPoint: nav.nextPoint,
    prevSet: nav.prevSet,
    nextSet: nav.nextSet,
    prevHighlight: nav.prevHighlight,
    nextHighlight: nav.nextHighlight,
  },
  wake: () => stage.value?.wake(),
})

/**
 * Throw away the recording and tag the match again from the first point.
 *
 * Only what was captured while watching goes: the rally log and the breaks.
 * The match itself is untouched — roster, venue, type, scoring rules, who
 * served first and which half of the court is ours were all decided before a
 * single point was tagged, and having to enter them again to fix a mistagged
 * first set was the reason this button was frightening to press.
 *
 * `tagging_status` is left alone too: a match being re-tagged is being edited,
 * and the reload below settles it to `in_progress`.
 */
const resetting = ref(false)

async function resetMatch() {
  const confirmed = confirm(
    'Clear every point and break tagged on this match and start the recording '
    + 'over? The roster, scoring rules, type and video all stay. This cannot '
    + 'be undone.',
  )
  if (!confirmed) return

  resetting.value = true
  await Promise.all([
    client.from('rallies').delete().eq('match_id', matchId),
    client.from('match_breaks').delete().eq('match_id', matchId),
  ])

  // A full reload rather than a refetch: the tagging session still holds the
  // old rally log in memory, and its next autosave would write it all back.
  window.location.reload()
}

/**
 * One tagging action, wherever it came from.
 *
 * A key and a thumb on the phone pad are the same instruction, and they must
 * stay the same instruction: both resolve the point being watched from the
 * player's own clock and both act on the session the same way. Splitting them
 * is how the pad and the keyboard end up disagreeing about which point a
 * highlight lands on.
 */
function runTagAction(action: KeybindActionId) {
  const time = stage.value?.getTime() ?? 0
  // Resolved from the player's own clock rather than from `currentRallyIdx`,
  // which trails it by up to a frame: the same rally in all but the instant a
  // point turns over, and that instant is exactly when a key gets pressed.
  const watched = currentRallyAt(session.derived.value, time)?.idx ?? null

  /** Editing actions act on the point on screen; with none, they do nothing. */
  function onWatched(fn: (idx: number) => void) {
    if (watched !== null) fn(watched)
  }

  switch (action) {
    case 'pointUs': session.addRally(1, time); break
    case 'pointThem': session.addRally(2, time); break
    case 'let': session.addLet(time); break
    case 'highlight': onWatched(idx => session.toggleHighlight(idx)); break
    case 'break': breakThenAskServe(time); break
    case 'scorer1': onWatched(idx => session.setScorer(idx, slotToPlayerId.value[1] ?? null)); break
    case 'scorer2': onWatched(idx => session.setScorer(idx, slotToPlayerId.value[2] ?? null)); break
    case 'scorer3': onWatched(idx => session.setScorer(idx, slotToPlayerId.value[3] ?? null)); break
    case 'scorer4': onWatched(idx => session.setScorer(idx, slotToPlayerId.value[4] ?? null)); break
    case 'undo': session.undo(); break
    case 'redo': session.redo(); break
    case 'save': session.saveNow(); break
  }
}

/**
 * Who serves, asked as a set starts. The break pressed as play resumes after
 * the warm-up (no point yet) or after a set's last point is the moment the
 * server is on screen, so the prompt opens over the video right then: once per
 * gap, on the first break pressed in it.
 */
const servePrompt = ref<{ setNumber: number, servingSide: Side | null } | null>(null)

function breakThenAskServe(time: number) {
  const before = session.derived.value.rallyStates.filter(r => r.endsAtSeconds <= time)
  const last = before[before.length - 1]
  const gapStart = last?.endsAtSeconds ?? 0
  const firstInGap = !session.breaks.value.some(b => b.startsAtSeconds >= gapStart && b.startsAtSeconds < time && b.endsAtSeconds !== null)
  const count = session.breaks.value.length
  session.endBreak(time)
  if (!firstInGap || session.breaks.value.length === count) return

  if (!last) servePrompt.value = { setNumber: 1, servingSide: null }
  else if (last.endedSet && !last.endedMatch && match.value?.format === 'doubles') {
    const winner = (last.scoreAfter[0] > last.scoreBefore[0] ? 1 : 2) as Side
    servePrompt.value = { setNumber: last.setNumber + 1, servingSide: winner }
  }
  if (servePrompt.value) stage.value?.pause()
}

/** At 0–0 the right-court player serves, so the server and receiver ARE the right-court slots. */
async function saveServe(server: Slot, receiver: Slot | null) {
  const prompt = servePrompt.value
  servePrompt.value = null
  if (!prompt || !bundle.value?.match) return
  const serverSide: Side = server <= 2 ? 1 : 2
  const right1 = serverSide === 1 ? server : receiver
  const right2 = serverSide === 2 ? server : receiver

  if (prompt.setNumber === 1) {
    const patch = {
      initial_server_side: serverSide,
      ...(right1 ? { side1_right_court_slot: right1 } : {}),
      ...(right2 ? { side2_right_court_slot: right2 } : {}),
    }
    Object.assign(bundle.value.match, patch)
    await client.from('matches').update(patch).eq('id', matchId)
  }
  else {
    const row = {
      match_id: matchId,
      set_number: prompt.setNumber,
      server_slot: server,
      side1_right_court_slot: right1,
      side2_right_court_slot: right2,
    }
    bundle.value.setStarts = [...bundle.value.setStarts.filter(g => g.set_number !== prompt.setNumber), row]
    await client.from('match_set_starts').upsert(row)
  }
  stage.value?.play()
}

/** The point list is as tall as the video and its timeline, never the whole page. */
const playerBox = ref<HTMLElement | null>(null)
const playerHeight = ref<number | null>(null)
let playerObserver: ResizeObserver | null = null
onMounted(() => {
  if (!playerBox.value) return
  playerObserver = new ResizeObserver(([entry]) => {
    playerHeight.value = entry ? Math.round(entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height) : null
  })
  playerObserver.observe(playerBox.value)
})
onBeforeUnmount(() => playerObserver?.disconnect())

function typing(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null
  return !!target
    && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)
}

/**
 * Every key comes from the editable bindings, so nothing here assumes a
 * layout. The cheat sheet listens in the capture phase while it is waiting
 * for a key, which stops a rebind from also scoring a point.
 */
function onKeydown(event: KeyboardEvent) {
  if (typing(event)) return

  // Playback, volume, fullscreen and the overlays are the same everywhere, so
  // they are handled once, in one place, and this page only keeps what is
  // genuinely about tagging.
  if (playerKeys.handle(event)) return

  const action = actionFor(event)
  if (!action) return

  event.preventDefault()
  runTagAction(action)
}

/** Play/pause happens on the release, since a held key is a speed boost. */
function onKeyup(event: KeyboardEvent) {
  if (typing(event)) return
  playerKeys.handleUp(event)
}

function beforeUnload(event: BeforeUnloadEvent) {
  if (session.dirty.value) event.preventDefault()
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('keyup', onKeyup)
  window.addEventListener('beforeunload', beforeUnload)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('keyup', onKeyup)
  window.removeEventListener('beforeunload', beforeUnload)
})

onBeforeRouteLeave(() => {
  if (!session.dirty.value) return true
  return confirm('You have unsaved tagging changes. Leave anyway?')
})

const saveLabel = computed(() => {
  if (session.saveState.value === 'saving') return 'Saving…'
  if (session.saveState.value === 'error') return `Save failed: ${session.saveError.value}`
  return session.dirty.value ? 'Unsaved' : 'Saved'
})
</script>

<template>
  <div v-if="match">

    <AdminToolHeader :icon="Tag" :title="match.youtube_title || match.title">
      <template #actions>
      <div class="flex flex-wrap items-center gap-2 text-sm sm:gap-3">
        <span v-if="session.saveState.value === 'error'" data-testid="save-state" class="text-accent" role="alert">{{ saveLabel }}</span>
        <button
          data-testid="undo"
          class="btn btn-sm btn-ghost hidden sm:inline-flex"
          :disabled="!session.canUndo.value"
          @click="session.undo()"
        >
          <Undo2 :size="14" aria-hidden="true" /> Undo
        </button>
        <button
          data-testid="redo"
          class="btn btn-sm btn-ghost hidden sm:inline-flex"
          :disabled="!session.canRedo.value"
          @click="session.redo()"
        >
          <Redo2 :size="14" aria-hidden="true" /> Redo
        </button>
        <button
          data-testid="reset-match"
          type="button"
          class="btn btn-sm btn-ghost"
          :disabled="resetting"
          title="Clear every point and break tagged, and record this match again"
          @click="resetMatch"
        >
          <RotateCcw :size="14" :class="resetting ? 'animate-spin' : ''" aria-hidden="true" />
          Reset
        </button>
      </div>
      </template>
    </AdminToolHeader>

    <!--
      The point list gets a generous fixed column and the video takes all the
      rest, so the rally is as large as the screen allows while the list it
      feeds stays fully readable beside it.
    -->
    <div class="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(30rem,42rem)]">
      <div>
        <!--
          On a phone the video is pinned under the header and the pad is worked
          below it: tagging is watching, and a player that scrolls away is a
          player you tag from memory. On a desktop there is room for both at
          once, so the pin comes off.
        -->
        <div
          class="sticky top-16 z-20 -mx-4 border-b border-line bg-bg/95 px-4 pb-2 pt-2 backdrop-blur-xl lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none"
        >
          <div ref="playerBox">
          <PlayerYouTubeStage
            ref="stage"
            @nudge="playerKeys.nudge"
            :video-id="match.youtube_video_id"
            restore-focus
          >
            <template #overlay="{ chromeVisible, isFullscreen }">
              <PlayerScoreBoard
                v-if="scoreboard.visible.value"
                :playback="playback"
                :derived="session.derived.value"
                :names="names"
                :side-labels="sideLabels"
                :clubs="clubs"
                :format="(match.format as MatchFormat)"
              />

              <PlayerStageChrome
                keybind-scope="all"
                :chrome-visible="chromeVisible"
                :is-fullscreen="isFullscreen"
                :is-playing="stage?.isPlaying ?? false"
                :current-time="currentTime"
                :duration="duration"
                :rate="stage?.rate ?? 1"
                :rates="stage?.rates ?? [1]"
                :volume="stage?.volume ?? 100"
                :muted="stage?.muted ?? false"
                :timeline-visible="timeline.visible.value"
                :volume-flash="playerKeys.volumeFlash.value"
                :rate-flash="playerKeys.rateFlash.value"
                :seek-flash="playerKeys.seekFlash.value"
                :jump-flash="playerKeys.jumpFlash.value"
                @toggle="stage?.toggle()"
                @toggle-fullscreen="stage?.toggleFullscreen()"
                @set-rate="value => stage?.setRate(value)"
                @set-volume="value => stage?.setVolume(value)"
                @toggle-mute="stage?.toggleMute()"
                @native-controls="stage?.enterNativeMode()"
              >
                <template #timeline>
                  <PlayerMatchTimeline
                    overlay
                    :derived="session.derived.value"
                    :duration="duration"
                    :current-time="currentTime"
                    :breaks="session.breaks.value"
                    :video-id="match.youtube_video_id"
                    @seek="seekAndPlay"
                  />
                </template>
              </PlayerStageChrome>

              <TaggingServePrompt
                v-if="servePrompt"
                :set-number="servePrompt.setNumber"
                :serving-side="servePrompt.servingSide"
                :format="(match.format as MatchFormat)"
                :names="names"
                @choose="saveServe"
                @close="servePrompt = null"
              />
            </template>
          </PlayerYouTubeStage>
          <PlayerMatchTimeline
            class="mt-3"
            :derived="session.derived.value"
            :duration="duration"
            :current-time="currentTime"
            :breaks="session.breaks.value"
            :video-id="match.youtube_video_id"
            @seek="seekAndPlay"
          />
          </div>

          <!--
            The pad is pinned with the video, not under it. Pinned content
            overlaps whatever scrolls beneath, and a point button that slides
            under the player is a point button that seeks the timeline instead
            — so on a phone the whole working surface travels together, and it
            is the reference material below that scrolls past.
          -->
          <TaggingScorePad
            class="mt-2 lg:hidden"
            :derived="session.derived.value"
            :names="names"
            :side-labels="sideLabels"
            :slot-to-player-id="slotToPlayerId"
            :format="(match.format as MatchFormat)"
            :current-idx="currentRallyIdx"
            :can-undo="session.canUndo.value"
            :can-redo="session.canRedo.value"
            :open-break="!!session.openBreak.value"
            @action="runTagAction"
            @seek="seekAndPlay"
          />
        </div>

        <p
          v-if="session.openBreak.value"
          data-testid="break-open"
          class="mt-2 rounded-lg border border-accent/35 bg-accent-soft px-3 py-1.5 text-xs text-accent"
        >
          Break left open since {{ Math.floor(session.openBreak.value.startsAtSeconds / 60) }}m —
          press the break key where play resumes to close it.
        </p>
        <PlayerMarkerNavigator
          class="mt-4"
          :derived="session.derived.value"
          :current-time="currentTime"
          :breaks="session.breaks.value"
          @seek="(s: number) => stage?.seekTo(s)"
        />
        <MatchDetails
          class="mt-4"
          :derived="session.derived.value"
          :breaks="session.breaks.value"
          :format="(match.format as MatchFormat)"
          :names="names"
          :side-labels="sideLabels"
          :slot-to-player-id="slotToPlayerId"
          :player-rows="playerRows"
          :points-to-win="match.points_to_win ?? 21"
        />
      </div>
      <TaggingPointList
        class="lg:self-start"
        :style="playerHeight ? { maxHeight: `${playerHeight}px` } : undefined"
        :rallies="session.rallies.value"
        :breaks="session.breaks.value"
        :derived="session.derived.value"
        :names="names"
        :slot-to-player-id="slotToPlayerId"
        :current-idx="currentRallyIdx"
        :last-inserted="session.lastInserted.value"
        @seek="seekAndPlay"
        @flip="session.flipWinner"
        @toggle-let="session.toggleLet"
        @toggle-highlight="session.toggleHighlight"
        @set-scorer="session.setScorer"
        @set-timestamp="session.setTimestamp"
        @delete="session.deleteRally"
        @delete-break="session.deleteBreak"
      />
    </div>
  </div>
  <p v-else class="text-slate-400">
    Match not found.
  </p>
</template>

import type { ReelClip, ReelProject } from '~~/shared/reel'
import { emptyProject, parseProject, projectFileName } from '~~/shared/reel'

/** The custom extension. Plain JSON inside, so it diffs and it opens. Older saves are `.reel`. */
export const REEL_EXTENSION = 'clip'

const HISTORY_LIMIT = 40

/**
 * The project being edited: one object, held for the session, written to
 * localStorage as it changes and to a `.clip` file when asked.
 *
 * `.clip` is JSON with a name on it. The alternative was CSV, which cannot
 * hold a nested music window or per-clip effects without inventing a second
 * format inside the first, and the alternative to that was a binary blob
 * nobody could open in an editor to see what their reel actually says.
 *
 * Every change goes through `edit`, which is what makes undo a snapshot stack
 * rather than a set of inverse operations — a trim, a reorder and a grade all
 * undo the same way, and a new control added later gets undo for free.
 */
export function useReelProject(matchId: string, orientation: ReelProject['orientation']) {
  // One project per match and format: the Highlights and the Shorts are two
  // different films and never share their clips.
  const STORAGE_KEY = `ust-reel-project-v1:${matchId}:${orientation}`
  /** Before the split, one project per match: kept for whichever format it was in. */
  const LEGACY_KEY = `ust-reel-project-v1:${matchId}`
  const key = `${matchId}-${orientation}`
  const project = useState<ReelProject>(`reel-project-${key}`, () => ({ ...emptyProject(), matchId, orientation }))
  const history = useState<string[]>(`reel-history-${key}`, () => [])
  const future = useState<string[]>(`reel-future-${key}`, () => [])
  const restored = useState(`reel-restored-${key}`, () => false)

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(project.value))
    }
    catch {
      // Private mode, or a project bigger than the quota. The session still
      // holds it, and the file save is the real durability story.
    }
  }

  onMounted(() => {
    if (restored.value) return
    restored.value = true
    try {
      const legacy = localStorage.getItem(LEGACY_KEY)
      const raw = localStorage.getItem(STORAGE_KEY)
        ?? (legacy && parseProject(legacy).orientation === orientation ? legacy : null)
      if (raw) project.value = { ...parseProject(raw), matchId, orientation }
    }
    catch {
      // A corrupt draft is not worth a broken editor; start clean.
    }
  })

  /**
   * Runs a mutation, having first taken a snapshot to come back to. A drag
   * records its first move only (`record: false` after), so one gesture is one
   * undo step; a change that changes nothing is not a step at all.
   */
  function edit(change: (draft: ReelProject) => void, { record = true } = {}) {
    const before = JSON.stringify(project.value)
    const draft = JSON.parse(before) as ReelProject
    change(draft)
    if (JSON.stringify(draft) === before) return
    if (record) {
      history.value = [...history.value, before].slice(-HISTORY_LIMIT)
      future.value = []
    }
    project.value = draft
    persist()
  }

  const canUndo = computed(() => history.value.length > 0)

  function undo() {
    const previous = history.value.at(-1)
    if (!previous) return
    history.value = history.value.slice(0, -1)
    future.value = [...future.value, JSON.stringify(project.value)]
    project.value = JSON.parse(previous) as ReelProject
    persist()
  }

  const canRedo = computed(() => future.value.length > 0)

  function redo() {
    const next = future.value.at(-1)
    if (!next) return
    future.value = future.value.slice(0, -1)
    history.value = [...history.value, JSON.stringify(project.value)]
    project.value = JSON.parse(next) as ReelProject
    persist()
  }

  /** A blank project for this match and format (undoable); the editor refills it. */
  function reset() {
    const { videoId, matchTitle, name } = project.value
    edit((draft) => {
      Object.assign(draft, { ...emptyProject(), matchId, orientation, videoId, matchTitle, name })
    })
  }

  // ── Clips ────────────────────────────────────────────────────────────────

  function addClips(clips: ReelClip[], { replace = false } = {}) {
    edit((draft) => {
      draft.clips = replace ? clips : [...draft.clips, ...clips]
    })
  }

  function updateClip(id: string, patch: Partial<ReelClip>, options?: { record?: boolean }) {
    edit((draft) => {
      const clip = draft.clips.find(c => c.id === id)
      if (clip) Object.assign(clip, patch)
    }, options)
  }

  function removeClip(id: string) {
    edit((draft) => {
      draft.clips = draft.clips.filter(c => c.id !== id)
    })
  }

  /** Moves a clip by `delta` places, clamped rather than wrapped. */
  function moveClip(id: string, delta: number) {
    edit((draft) => {
      const at = draft.clips.findIndex(c => c.id === id)
      if (at === -1) return
      const to = Math.min(draft.clips.length - 1, Math.max(0, at + delta))
      if (to === at) return
      const [clip] = draft.clips.splice(at, 1)
      draft.clips.splice(to, 0, clip!)
    })
  }

  /** Back into match order — the order a reel is usually meant to be in. */
  function sortClips() {
    edit((draft) => {
      draft.clips = [...draft.clips].sort((a, b) => a.from - b.from)
    })
  }

  function patch(change: Partial<ReelProject>) {
    edit((draft) => Object.assign(draft, change))
  }

  // ── The file ─────────────────────────────────────────────────────────────

  function download() {
    const blob = new Blob([JSON.stringify(project.value, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = projectFileName(project.value, REEL_EXTENSION)
    link.click()
    // Revoked on the next frame: revoking synchronously races the click on
    // Firefox, which has not finished reading the blob yet.
    requestAnimationFrame(() => URL.revokeObjectURL(url))
  }

  async function openFile(file: File) {
    // A file saved from another match keeps its edit but is cut from this match.
    const opened = { ...parseProject(await file.text()), matchId, videoId: project.value.videoId, matchTitle: project.value.matchTitle }
    history.value = [...history.value, JSON.stringify(project.value)].slice(-HISTORY_LIMIT)
    project.value = opened
    persist()
    return opened
  }

  function reset() {
    edit((draft) => {
      Object.assign(draft, emptyProject(), { matchId, videoId: draft.videoId, matchTitle: draft.matchTitle, name: draft.matchTitle || draft.name })
    })
  }

  return {
    project,
    edit,
    patch,
    undo,
    canUndo,
    redo,
    canRedo,
    reset,
    addClips,
    updateClip,
    removeClip,
    moveClip,
    sortClips,
    download,
    openFile,
    reset,
  }
}

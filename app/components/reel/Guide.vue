<script setup lang="ts">
import { X } from '@lucide/vue'

/** How the Shots editor is driven, mouse and keys. A native dialog: Esc and the backdrop close it. */

const dialog = ref<HTMLDialogElement | null>(null)
defineExpose({ showModal: () => dialog.value?.showModal() })

const SECTIONS: { title: string, rows: [string, string][] }[] = [
  {
    title: 'Timeline',
    rows: [
      ['Drag the strip, or a shot', 'Scrub: the playhead stays in the middle, the film moves under it'],
      ['Mouse wheel / trackpad', 'Scrub'],
      ['Ctrl + wheel, + / −', 'Zoom in / out'],
      ['Click a shot', 'Select it (white frame, trim handles)'],
      ['Click the empty strip', 'Go there, drop the selection'],
      ['Drag a white edge', 'Trim the shot; snaps to the playhead'],
      ['Hold a shot still, then drag', 'Reorder (the strip zooms out to show every slot)'],
      ['Double-click a shot', 'Split it there'],
    ],
  },
  {
    title: 'Toolbar',
    rows: [
      ['Split', 'Cut the shot under the playhead in two'],
      ['Speed', 'Presets ¼× to 3×, or the slider up to 4×'],
      ['Slide', 'Then drag the selected shot: same length, another moment of the match. Click again or Esc to leave'],
      ['Cut · Copy · Paste · Duplicate · Delete', 'On the selected shot; paste lands after it'],
    ],
  },
  {
    title: 'Music & sound',
    rows: [
      ['Music tab → link or file', 'Each song goes on its own track under the film, at the playhead'],
      ['Lane under the shots', "The video's own sound, at its level in the mix (Music tab: Video sound)"],
      ['Click a song', 'Select it: white frame, trim edges, fade dots, volume line'],
      ['Drag a selected song', 'Move it in the film; its start snaps to the playhead'],
      ['Slide + drag a selected song', 'Keep its place, pick another part of the song'],
      ['Drag its white edges', 'Trim where it comes in / stops'],
      ['Drag the dots on its top corners', 'Fade in / fade out'],
      ['Drag its white line up / down', 'Volume (0–150 %)'],
      ['Alt + ← →', 'Nudge the selected song 1/60 s (Shift: 0.1 s)'],
      ['Music tab numbers', 'Comes in at / from (song) to the millisecond, with ±1 frame and ±0.1 s buttons'],
      ['Syncing a beat', 'Zoom in, park the playhead on the hit (its spike in the video sound), drag the song until its beat sits on the line, play, nudge'],
    ],
  },
  {
    title: 'Adding shots',
    rows: [
      ['Click a rally in the list', 'Watch it alone on the stage'],
      ['Enter, + or double-click', 'Add it after the selected shot (or the one under the playhead)'],
      ['Esc', 'Back to the film'],
      ['From the highlights', 'Every starred rally at once, padded (replaces the shots)'],
    ],
  },
  {
    title: 'Keys',
    rows: [
      ['Space', 'Play / pause'],
      ['← →', '0.1 s (Shift: 1 s)'],
      ['↑ ↓', 'Previous / next shot, selected'],
      ['Alt + ← →', 'Move the selected shot earlier / later'],
      ['S (or B)', 'Split at the playhead'],
      ['Q / W', 'Trim the shot up to / from the playhead'],
      ['[ ]', 'Slower / faster'],
      ['Del', 'Delete the selected shot or song'],
      ['Ctrl + X / C / V / D', 'Cut / copy / paste / duplicate'],
      ['Ctrl + Z, Ctrl + Shift + Z', 'Undo, redo (a whole drag is one step)'],
      ['Home / End', 'Start / end of the film'],
      ['Esc', 'Close preview, leave Slide, deselect'],
      ['?', 'This guide'],
    ],
  },
]
</script>

<template>
  <dialog
    ref="dialog"
    class="m-auto w-[min(44rem,calc(100vw-2rem))] rounded-2xl border border-line bg-panel p-0 text-ink backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    @click.self="dialog?.close()"
  >
    <div class="max-h-[80vh] overflow-y-auto p-5">
      <div class="flex items-center">
        <h2 class="font-display text-lg font-bold uppercase tracking-[0.08em]">
          Editing shots
        </h2>
        <button type="button" class="ml-auto grid size-9 place-items-center rounded-lg text-ink-muted hover:text-ink" aria-label="Close" @click="dialog?.close()">
          <X :size="16" aria-hidden="true" />
        </button>
      </div>
      <section v-for="section in SECTIONS" :key="section.title" class="mt-4">
        <h3 class="label">
          {{ section.title }}
        </h3>
        <dl class="mt-1.5 divide-y divide-line/60 rounded-xl border border-line">
          <div v-for="[what, does] in section.rows" :key="what" class="grid grid-cols-[minmax(0,13rem)_1fr] gap-3 px-3 py-2 text-sm">
            <dt class="font-mono text-xs text-ink">
              {{ what }}
            </dt>
            <dd class="text-ink-muted">
              {{ does }}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  </dialog>
</template>

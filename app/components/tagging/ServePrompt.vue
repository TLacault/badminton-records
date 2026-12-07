<script setup lang="ts">
import type { MatchFormat, Side, Slot } from '~~/shared/badminton'
import { X } from '@lucide/vue'
import { shortName } from '~/utils/players'

/**
 * Who serves and who receives, asked over the video as a set is about to start:
 * after the warm-up break for set 1, after the set break for the next ones.
 * Set 1 picks among all four; a later set is served by the side that won the
 * last one, so only which partner is left to say.
 */
const props = defineProps<{
  setNumber: number
  format: MatchFormat
  names: Record<number, string>
  /** The side that must serve, or null when anyone may (set 1). */
  servingSide: Side | null
}>()

const emit = defineEmits<{
  choose: [server: Slot, receiver: Slot | null]
  close: []
}>()

const server = ref<Slot | null>(null)

const sideSlots = (side: Side): Slot[] =>
  props.format === 'doubles' ? (side === 1 ? [1, 2] : [3, 4]) : [side === 1 ? 1 : 3]

const choices = computed<Slot[]>(() => {
  if (server.value === null) return props.servingSide ? sideSlots(props.servingSide) : [...sideSlots(1), ...sideSlots(2)]
  return sideSlots(server.value <= 2 ? 2 : 1)
})

function pick(slot: Slot) {
  if (server.value === null) {
    // Singles: the receiver is whoever is left, nothing more to ask.
    if (props.format === 'singles') return emit('choose', slot, null)
    server.value = slot
    return
  }
  emit('choose', server.value, slot)
}
</script>

<template>
  <div class="absolute inset-0 z-30 grid place-items-center bg-black/45 p-4 backdrop-blur-[2px]" @click.self="emit('close')">
    <div data-testid="serve-prompt" @click.stop class="w-full max-w-sm rounded-2xl p-4 glass" role="dialog" :aria-label="`Set ${setNumber} serve`">
      <div class="flex items-center justify-between">
        <p class="label !text-ink">Set {{ setNumber }} · {{ server === null ? 'who serves?' : 'who receives?' }}</p>
        <button type="button" class="text-ink-subtle hover:text-ink" title="Skip" @click="emit('close')">
          <X :size="15" />
        </button>
      </div>
      <p v-if="server !== null" class="mt-1 text-xs text-ink-subtle">
        {{ shortName(names[server] ?? '') }} serves
        <button type="button" class="ml-1 underline hover:text-ink" @click="server = null">change</button>
      </p>
      <div class="mt-3 grid grid-cols-2 gap-2">
        <button
          v-for="slot in choices"
          :key="slot"
          type="button"
          class="btn btn-ghost justify-center"
          :class="slot <= 2 ? 'text-accent' : ''"
          @click="pick(slot)"
        >
          {{ shortName(names[slot] ?? `Slot ${slot}`) }}
        </button>
      </div>
    </div>
  </div>
</template>

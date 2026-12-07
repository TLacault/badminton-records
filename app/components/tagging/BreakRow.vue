<script setup lang="ts">
import type { BreakInput } from '~~/shared/badminton'
import { X } from '@lucide/vue'

const props = withDefaults(
  defineProps<{
    brk: BreakInput
    /** Briefly highlights a break that was just tagged. */
    flash?: boolean
  }>(),
  { flash: false },
)

const emit = defineEmits<{
  delete: [idx: number]
}>()

/** Dead time, in whole seconds. An open break has no length to show yet. */
const length = computed(() => {
  const end = props.brk.endsAtSeconds
  return end === null ? 'open' : `${Math.round(end - props.brk.startsAtSeconds)}s`
})
</script>

<template>
  <!-- A pause between points is a divider, not a row: the points are what is read. -->
  <li
    data-testid="break-row"
    class="group flex items-center gap-2 py-0.5 text-[0.625rem] text-ink-subtle"
    :class="flash ? 'point-flash' : ''"
    :data-break-idx="brk.idx"
    :title="`Break ${formatClock(brk.startsAtSeconds)} → ${brk.endsAtSeconds === null ? 'open' : formatClock(brk.endsAtSeconds)}`"
  >
    <span class="h-px flex-1 bg-line-strong" aria-hidden="true" />
    <span class="tabular-nums" :class="brk.endsAtSeconds === null ? 'text-accent' : 'opacity-70'">{{ length }}</span>
    <span class="h-px flex-1 bg-line-strong" aria-hidden="true" />
    <button
      data-testid="break-delete"
      class="opacity-0 transition-opacity duration-150 hover:text-accent focus-visible:opacity-100 group-hover:opacity-100"
      title="Delete break"
      @click="emit('delete', brk.idx)"
    >
      <X :size="12" />
    </button>
  </li>
</template>

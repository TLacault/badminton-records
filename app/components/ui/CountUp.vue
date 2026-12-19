<script setup lang="ts">
/**
 * A number that counts to its value (and to each new one) instead of
 * snapping. Server-rendered at the final value, so nothing is wrong before
 * hydration; reduced motion snaps.
 */
const props = withDefaults(defineProps<{ value: number, duration?: number }>(), { duration: 700 })
const shown = ref(props.value)
let frame = 0

function run(from: number, to: number) {
  cancelAnimationFrame(frame)
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || from === to) {
    shown.value = to
    return
  }
  const start = performance.now()
  const tick = (t: number) => {
    const p = Math.min(1, (t - start) / props.duration)
    const eased = 1 - (1 - p) ** 4
    shown.value = Math.round(from + (to - from) * eased)
    if (p < 1) frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
}

onMounted(() => run(0, props.value))
watch(() => props.value, (to, from) => run(from, to))
onBeforeUnmount(() => cancelAnimationFrame(frame))
</script>

<template>
  <span>{{ shown }}</span>
</template>

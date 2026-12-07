<script setup lang="ts">
import type { Adjust } from '~~/shared/reel'
import { RotateCcw } from '@lucide/vue'
import { ADJUST_GROUPS, isNeutral, NO_ADJUST, readAdjust } from '~~/shared/reel'

/** Picture correction sliders (shared/reel/adjust.ts), for the clip editor and the YouTube edit. Double-click a slider to zero it. */
const props = defineProps<{ modelValue: Adjust | null | undefined }>()
const emit = defineEmits<{ 'update:modelValue': [value: Adjust] }>()

const value = computed(() => readAdjust(props.modelValue))
const set = (key: keyof Adjust, n: number) => emit('update:modelValue', { ...value.value, [key]: n })
const shown = (n: number) => `${n > 0 ? '+' : ''}${Math.round(n * 100)}`
</script>

<template>
  <div>
    <div class="flex items-center justify-between gap-3">
      <p class="label">{{ $t('adjust.title') }}</p>
      <button v-if="!isNeutral(value)" type="button" class="btn btn-sm btn-ghost" @click="emit('update:modelValue', { ...NO_ADJUST })">
        <RotateCcw :size="13" aria-hidden="true" /> {{ $t('adjust.reset') }}
      </button>
    </div>
    <fieldset v-for="group in ADJUST_GROUPS" :key="group.id" class="mt-3">
      <legend class="text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-ink-subtle">{{ $t(`adjust.${group.id}`) }}</legend>
      <div class="mt-1.5 grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2">
      <label v-for="key in group.keys" :key="key" class="block" @dblclick="set(key, 0)">
        <span class="flex justify-between text-xs text-ink-muted">
          <span>{{ $t(`adjust.${key}`) }}</span>
          <span class="font-mono tabular-nums" :class="value[key] ? 'text-ink' : 'text-ink-subtle'">{{ shown(value[key]) }}</span>
        </span>
        <input
          type="range" step="0.01" :min="key === 'sharpness' ? 0 : -1" max="1"
          class="mt-1 w-full accent-[var(--ui-accent)]"
          :value="value[key]"
          :aria-label="$t(`adjust.${key}`)"
          @input="set(key, Number(($event.target as HTMLInputElement).value))"
        >
      </label>
      </div>
    </fieldset>
    <p class="mt-2 text-[0.6875rem] leading-relaxed text-ink-subtle">{{ $t('adjust.hint') }}</p>
  </div>
</template>

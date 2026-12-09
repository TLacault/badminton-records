<script setup lang="ts">
import type { Component } from 'vue'

/**
 * The first line of every admin page, library and tools alike (Videos, Players,
 * Clubs, Types, New match, Setup, Tag, YouTube, Highlights, Shorts, Pipeline):
 * the tool's icon and the video's title on the left, the tool's history
 * (undo, redo, reset, save state) on the right. Under it, every tool uses the
 * tagger's grid: `grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(30rem,42rem)]`,
 * player left, the tool's panels right.
 */
defineProps<{ icon: Component, title?: string, subtitle?: string | null }>()
</script>

<template>
  <header class="animate-rise flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
    <div class="flex min-w-0 flex-1 items-center gap-3">
      <span class="relative grid size-10 shrink-0 place-items-center rounded-xl bg-brand bg-gradient-to-br from-accent to-brand text-on-brand shadow-[0_8px_24px_-10px_var(--ui-accent)]">
        <span class="absolute inset-0 rounded-xl motion-safe:animate-[glow-pulse_3.2s_ease-in-out_infinite]" style="box-shadow: var(--ui-glow-soft)" aria-hidden="true" />
        <component :is="icon" :size="18" class="relative" aria-hidden="true" />
      </span>
      <div class="min-w-0 flex-1">
        <slot name="title">
          <h1 class="truncate font-display text-2xl font-bold uppercase leading-tight tracking-tight sm:text-3xl">
            {{ title }}
          </h1>
        </slot>
        <p v-if="subtitle" class="truncate text-sm text-ink-subtle">
          {{ subtitle }}
        </p>
      </div>
    </div>
    <div class="flex flex-wrap items-center gap-2 text-sm">
      <slot name="actions" />
    </div>
  </header>
</template>

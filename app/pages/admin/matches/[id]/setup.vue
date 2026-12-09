<script setup lang="ts">
import { SlidersHorizontal } from '@lucide/vue'

definePageMeta({ middleware: 'admin', layout: 'admin', wide: true, matchTool: 'setup', pageTransition: false })

const route = useRoute()
const id = route.params.id as string
</script>

<template>
  <div class="mx-auto max-w-6xl">

    <AdminToolHeader :icon="SlidersHorizontal" title="Setup" subtitle="Players, type and event: every tool and thumbnail reads them from here" />

    <MatchForm class="mt-4" :match-id="id" />
  </div>
</template>

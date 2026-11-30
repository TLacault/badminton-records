<script setup lang="ts">
/** One match's chain; the session screen (/admin/sessions/[date]) runs several. */
definePageMeta({ middleware: 'admin', layout: 'admin', wide: true, matchTool: 'pipeline', pageTransition: false })
const route = useRoute()
</script>

<template>
  <AdminPipeline :match-id="route.params.id as string" />
</template>

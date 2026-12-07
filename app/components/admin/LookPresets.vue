<script setup lang="ts">
import type { Adjust } from '~~/shared/reel'
import type { Database } from '~/types/database.types'
import { Check, ChevronDown, Pencil, Save, Trash2, X } from '@lucide/vue'
import { LOOK_PRESETS, NO_ADJUST, readAdjust, sameAdjust } from '~~/shared/reel'

/**
 * Filters for the Look tab: none, the ready-made ones (shared/reel LOOK_PRESETS)
 * and the admin's own (look_presets, shared by every match). The sliders sit
 * folded below, with Save filter to keep what they make.
 */
const props = defineProps<{ modelValue: Adjust | null | undefined }>()
const emit = defineEmits<{ 'update:modelValue': [value: Adjust] }>()

const client = useSupabaseClient<Database>()
const current = computed(() => readAdjust(props.modelValue))

const { data: mine, refresh } = await useAsyncData('look-presets', async () => {
  const { data } = await client.from('look_presets').select('id, name, adjust').order('created_at')
  return (data ?? []).map(p => ({ id: p.id, name: p.name, adjust: readAdjust(p.adjust) }))
}, { default: () => [] })

const builtIn = LOOK_PRESETS.map(p => ({ ...p, adjust: readAdjust(p.adjust) }))
const apply = (a: Adjust) => emit('update:modelValue', { ...a })

const open = ref(false)
const newName = ref('')
const error = ref<string | null>(null)

async function save() {
  const name = newName.value.trim().slice(0, 60)
  if (!name) return
  error.value = null
  const { error: e } = await client.from('look_presets').insert({ name, adjust: current.value as unknown as Database['public']['Tables']['look_presets']['Insert']['adjust'] })
  if (e) error.value = e.message
  else newName.value = ''
  await refresh()
}

const renaming = ref<string | null>(null)
const renameTo = ref('')
function startRename(p: { id: string, name: string }) {
  renaming.value = p.id
  renameTo.value = p.name
}
async function rename(id: string) {
  const name = renameTo.value.trim().slice(0, 60)
  renaming.value = null
  if (!name) return
  await client.from('look_presets').update({ name }).eq('id', id)
  await refresh()
}
async function remove(id: string) {
  await client.from('look_presets').delete().eq('id', id)
  await refresh()
}

/** Overwrite a saved filter with what the sliders say now. */
async function overwrite(id: string) {
  await client.from('look_presets').update({ adjust: current.value as unknown as Database['public']['Tables']['look_presets']['Update']['adjust'] }).eq('id', id)
  await refresh()
}

const isCustom = computed(() => ![NO_ADJUST, ...builtIn.map(p => p.adjust), ...mine.value.map(p => p.adjust)].some(a => sameAdjust(a, current.value)))

const CHIP = 'flex min-h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors duration-150'
const chipClass = (on: boolean) => (on ? 'border-accent/60 bg-accent-soft text-ink' : 'border-line text-ink-muted hover:border-line-strong hover:text-ink')
</script>

<template>
  <div class="flex flex-col gap-4">
    <section>
      <p class="label">Filters</p>
      <div class="mt-2 flex flex-wrap gap-1.5">
        <button type="button" :class="[CHIP, chipClass(sameAdjust(NO_ADJUST, current))]" @click="apply(NO_ADJUST)">None</button>
        <button
          v-for="p in builtIn"
          :key="p.id"
          type="button"
          :class="[CHIP, chipClass(sameAdjust(p.adjust, current))]"
          @click="apply(p.adjust)"
        >{{ p.name }}</button>
        <span v-if="isCustom" :class="[CHIP, chipClass(true)]">Custom</span>
      </div>
    </section>

    <section>
      <p class="label">Your filters</p>
      <p v-if="!mine.length" class="mt-2 text-xs text-ink-subtle">None saved yet: set the sliders below, then Save filter.</p>
      <ul v-else class="mt-2 flex flex-col gap-1">
        <li
          v-for="p in mine"
          :key="p.id"
          class="group flex min-h-9 items-center gap-1.5 rounded-lg border pl-2.5 pr-1 text-xs transition-colors duration-150"
          :class="chipClass(sameAdjust(p.adjust, current))"
        >
          <form v-if="renaming === p.id" class="flex flex-1 items-center gap-1" @submit.prevent="rename(p.id)">
            <input v-model="renameTo" class="field !py-1 text-xs" maxlength="60" aria-label="New name" autofocus @keydown.esc="renaming = null">
            <button type="submit" class="btn btn-sm btn-ghost !px-1.5" aria-label="Save the name"><Check :size="13" /></button>
            <button type="button" class="btn btn-sm btn-ghost !px-1.5" aria-label="Cancel" @click="renaming = null"><X :size="13" /></button>
          </form>
          <template v-else>
            <button type="button" class="flex-1 py-2 text-left" @click="apply(p.adjust)">{{ p.name }}</button>
            <span class="flex opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover:opacity-100">
              <button type="button" class="btn btn-sm btn-ghost !px-1.5" title="Replace with the sliders' current look" :aria-label="`Update ${p.name}`" @click="overwrite(p.id)"><Save :size="13" /></button>
              <button type="button" class="btn btn-sm btn-ghost !px-1.5" :aria-label="`Rename ${p.name}`" title="Rename" @click="startRename(p)"><Pencil :size="13" /></button>
              <button type="button" class="btn btn-sm btn-ghost !px-1.5 hover:!text-accent" :aria-label="`Delete ${p.name}`" title="Delete" @click="remove(p.id)"><Trash2 :size="13" /></button>
            </span>
          </template>
        </li>
      </ul>
    </section>

    <section class="rounded-xl border border-line">
      <button
        type="button"
        class="flex w-full items-center gap-2 px-3 py-2.5 text-left"
        :aria-expanded="open"
        @click="open = !open"
      >
        <span class="label !text-ink">Adjust by hand</span>
        <ChevronDown :size="14" class="ml-auto text-ink-subtle transition-transform duration-200" :class="open ? 'rotate-180' : ''" aria-hidden="true" />
      </button>
      <div v-if="open" class="border-t border-line p-3">
        <AdminAdjustPanel :model-value="current" @update:model-value="apply" />
        <form class="mt-4 flex gap-1.5" @submit.prevent="save">
          <input v-model="newName" class="field !py-1.5 text-xs" maxlength="60" placeholder="Filter name" aria-label="Filter name">
          <button type="submit" class="btn btn-sm btn-primary shrink-0" :disabled="!newName.trim()">
            <Save :size="13" aria-hidden="true" /> Save filter
          </button>
        </form>
        <p v-if="error" class="mt-1.5 text-xs text-accent" role="alert">{{ error }}</p>
      </div>
    </section>
  </div>
</template>

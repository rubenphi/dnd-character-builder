<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  close: []
  import: [jsonText: string]
}>()

const { t } = useI18n()
const jsonText = ref('')

watch(() => props.open, (isOpen) => {
  if (isOpen) {
    jsonText.value = ''
  }
})

function submit() {
  const trimmed = jsonText.value.trim()
  if (!trimmed) return
  emit('import', trimmed)
  emit('close')
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      @click.self="emit('close')"
      @keydown.escape="emit('close')"
    >
      <div class="w-full max-w-lg rounded-xl bg-stone-800 border border-stone-700 p-6 shadow-xl flex flex-col gap-4">
        <div class="flex items-center justify-between">
          <h3 class="text-lg font-bold text-stone-100">📋 Pegar JSON</h3>
          <button
            type="button"
            @click="emit('close')"
            class="text-stone-400 hover:text-stone-200 cursor-pointer text-xl leading-none"
            :aria-label="t('common.cancel')"
          >
            &times;
          </button>
        </div>

        <textarea
          v-model="jsonText"
          rows="10"
          placeholder='{"name": "...", "variant": "dnd2024", ...}'
          class="w-full rounded-lg bg-stone-900 border border-stone-700 p-3 text-xs font-mono text-stone-200 placeholder-stone-500 focus:outline-none focus:border-amber-500 resize-y"
          autofocus
        />

        <div class="flex justify-end gap-2">
          <button
            type="button"
            @click="emit('close')"
            class="px-4 py-2 rounded-lg bg-stone-700 hover:bg-stone-600 text-stone-200 text-sm cursor-pointer transition-colors"
          >
            {{ t('common.cancel') }}
          </button>
          <button
            type="button"
            @click="submit"
            :disabled="!jsonText.trim()"
            class="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-semibold text-sm cursor-pointer transition-colors"
          >
            {{ t('review.importJson') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

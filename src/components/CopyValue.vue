<script setup lang="ts">
import { ref } from 'vue'

/** A value to paste somewhere else, with a Copy button */
const props = defineProps<{ value: string }>()

const copied = ref(false)
async function copy() {
    await navigator.clipboard.writeText(props.value)
    copied.value = true
    setTimeout(() => { copied.value = false }, 2000)
}
</script>

<template>
  <span class="copy-row">
    <code>{{ value }}</code>
    <button type="button" class="button button-secondary button-small" @click="copy">{{ copied ? 'Copied' : 'Copy' }}</button>
  </span>
</template>

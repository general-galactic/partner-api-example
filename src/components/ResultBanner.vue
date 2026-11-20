<script setup lang="ts">
import type { LastResult } from '../../server/api-types.js'

defineProps<{ result: LastResult }>()
</script>

<template>
  <p v-if="result.kind === 'connected'" class="banner banner-success">
    Linked. Crystal returned tokens, and this app's server stored them.
  </p>
  <p v-else-if="result.kind === 'denied'" class="banner">
    You didn't allow access, so nothing was linked.
  </p>
  <p v-else-if="result.kind === 'code_received'" class="banner banner-warning">
    {{ result.message }}
  </p>
  <p v-else class="banner banner-error">
    {{ result.message }}
  </p>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import type { WebhookStatus } from '../../server/api-types.js'
import { setWebhookSecrets } from '../api.js'

/**
 * The webhook signing key(s) Crystal gave you, entered here like the client secret. A real integration loads them from
 * its secret store.
 */
defineProps<{ webhooks: WebhookStatus }>()
const emit = defineEmits<{ (event: 'changed'): void }>()

/** The key being typed. Never filled from the server: it only sends back each key's last 4 characters. */
const input = ref('')
const error = ref<string>()
const saving = ref(false)

async function save(value: string) {
    saving.value = true
    try {
        await setWebhookSecrets(value)
        input.value = ''
        error.value = undefined
        emit('changed')
    } catch (e) {
        error.value = e instanceof Error ? e.message : String(e)
    } finally {
        saving.value = false
    }
}
</script>

<template>
  <!-- Set: show which key, with Clear. Not set: the input and Save. -->
  <div v-if="webhooks.configured" class="credentials-summary">
    <dl class="settings-list">
      <dt>Webhook secret</dt>
      <dd>
        <template v-for="(hint, index) in webhooks.keyHints" :key="index"><template v-if="index > 0">, </template><code>whsec_••••{{ hint }}</code></template>
        <p v-if="webhooks.keyCount > 1" class="muted delivery-meta">Either key verifies, so you can switch to a new one without failed checks.</p>
      </dd>
    </dl>
    <div class="copy-row">
      <button type="button" class="button button-secondary button-small" :disabled="saving" @click="save('')">Clear</button>
    </div>
    <p v-if="error" class="banner banner-error">{{ error }}</p>
  </div>
  <form v-else class="credentials" @submit.prevent="save(input)">
    <label class="field">
      <span>Webhook secret</span>
      <input v-model="input" type="password" autocomplete="off" spellcheck="false" placeholder="whsec_…">
    </label>
    <div class="copy-row">
      <button type="submit" class="button button-primary" :disabled="saving || input.trim() === ''">Save</button>
    </div>
    <p class="muted delivery-meta">
      Until it's set, every webhook is rejected (503). While you switch to a new key, enter both, separated by a space.
    </p>
    <p v-if="error" class="banner banner-error">{{ error }}</p>
  </form>
</template>

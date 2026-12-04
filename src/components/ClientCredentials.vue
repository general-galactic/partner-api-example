<script setup lang="ts">
import { ref } from 'vue'
import type { ConnectionStatus } from '../../server/api-types.js'
import { clearCredentials, setCredentials } from '../api.js'

/**
 * The Partner API URL, client ID and secret this example uses, entered here so a hosted copy can be pointed at any
 * Partner API and app. A real integration loads them from its config and secret store and has nothing like this.
 */
const props = defineProps<{ status: ConnectionStatus }>()
const emit = defineEmits<{ (event: 'changed'): void }>()

/** Prefilled from CRYSTAL_API_URL when .env sets it */
const apiUrl = ref(props.status.apiUrl ?? props.status.defaultApiUrl ?? '')
/** Never filled from the server: it only sends back the client ID and the secret's last 4 characters */
const clientId = ref('')
const clientSecret = ref('')
const editing = ref(false)
const saving = ref(false)
const error = ref<string>()

function startEditing() {
    apiUrl.value = props.status.apiUrl ?? props.status.defaultApiUrl ?? ''
    clientId.value = props.status.clientId ?? ''
    clientSecret.value = ''
    error.value = undefined
    editing.value = true
}

async function save() {
    saving.value = true
    try {
        await setCredentials(apiUrl.value, clientId.value, clientSecret.value)
        clientSecret.value = ''
        error.value = undefined
        editing.value = false
        emit('changed')
    } catch (e) {
        error.value = e instanceof Error ? e.message : String(e)
    } finally {
        saving.value = false
    }
}

async function clear() {
    saving.value = true
    try {
        await clearCredentials()
        editing.value = false
        emit('changed')
    } catch (e) {
        error.value = e instanceof Error ? e.message : String(e)
    } finally {
        saving.value = false
    }
}

const copied = ref(false)
async function copyRedirectUri() {
    await navigator.clipboard.writeText(props.status.redirectUri)
    copied.value = true
    setTimeout(() => { copied.value = false }, 2000)
}
</script>

<template>
  <form v-if="editing || !status.clientId" class="credentials" @submit.prevent="save">
    <p class="muted">
      Enter the Crystal Partner API to use, and your app's client ID and secret there. Register this redirect URI for
      the app:
    </p>
    <div class="copy-row">
      <code>{{ status.redirectUri }}</code>
      <button type="button" class="button button-secondary" @click="copyRedirectUri">{{ copied ? 'Copied' : 'Copy' }}</button>
    </div>
    <label class="field">
      <span>Partner API URL</span>
      <input v-model="apiUrl" type="url" autocomplete="off" spellcheck="false" placeholder="https://…">
    </label>
    <label class="field">
      <span>Client ID</span>
      <input v-model="clientId" type="text" autocomplete="off" spellcheck="false">
    </label>
    <label class="field">
      <span>Client secret</span>
      <input v-model="clientSecret" type="password" autocomplete="off" spellcheck="false">
    </label>
    <p v-if="error" class="banner banner-error">{{ error }}</p>
    <div class="copy-row">
      <button type="submit" class="button button-primary" :disabled="saving || apiUrl.trim() === '' || clientId.trim() === '' || clientSecret.trim() === ''">
        Save
      </button>
      <button v-if="status.clientId" type="button" class="button button-secondary" :disabled="saving" @click="editing = false">Cancel</button>
    </div>
    <p class="muted delivery-meta">
      <template v-if="status.settingsSaved">Saved in this app's database, so they survive a restart.</template>
      <template v-else>
        Kept in memory (DATABASE=memory), so enter them again after a restart. With DATABASE=sqlite or postgres they're
        saved.
      </template>
    </p>
  </form>
  <div v-else class="credentials-summary">
    <dl class="settings-list">
      <dt>Partner API</dt>
      <dd><code>{{ status.apiUrl }}</code></dd>
      <dt>Client ID</dt>
      <dd><code>{{ status.clientId }}</code></dd>
      <dt>Client secret</dt>
      <dd><code>••••{{ status.clientSecretHint }}</code></dd>
    </dl>
    <div class="copy-row">
      <button type="button" class="button button-secondary button-small" :disabled="saving" @click="startEditing">Change</button>
      <button type="button" class="button button-secondary button-small" :disabled="saving" @click="clear">Clear</button>
    </div>
    <p v-if="status.connected" class="muted delivery-meta">
      Changing the URL or client ID disconnects the linked account in this example.
    </p>
    <hr class="divider">
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import type { WebhookDelivery, WebhookStatus, WebhookTestResponse } from '../../server/api-types.js'
import { clearWebhookDeliveries, getWebhooks, setWebhookSecrets, setWebhookTestResponse } from '../api.js'

const emit = defineEmits<{
    /** How many webhooks this example has received (it keeps the last 50) */
    (event: 'count', count: number): void
}>()

/** Recent webhooks, refreshed every few seconds. For watching Crystal's deliveries while you set up. */
const status = ref<WebhookStatus>()
const loadError = ref<string>()
let timer: ReturnType<typeof setInterval> | undefined

const testResponses: { value: WebhookTestResponse, label: string }[] = [
    { value: 'ok', label: '200: handle the event (normal)' },
    { value: 'error', label: '500: fail, Crystal retries' },
    { value: 'gone', label: '410: gone, Crystal stops sending for the link' },
    { value: 'slow', label: 'Too slow: answer after Crystal gives up, Crystal retries' },
    { value: 'redirect', label: '302: redirect, Crystal treats it as a failure' },
]

async function load() {
    try {
        status.value = await getWebhooks()
        emit('count', status.value.deliveries.length)
        loadError.value = undefined
    } catch (e) {
        loadError.value = e instanceof Error ? e.message : String(e)
    }
}

async function onTestResponse(event: Event) {
    await setWebhookTestResponse((event.target as HTMLSelectElement).value as WebhookTestResponse)
    await load()
}

/** The key being typed. Never filled from the server: it only sends back each key's last 4 characters. */
const secretInput = ref('')
const secretError = ref<string>()
const savingSecret = ref(false)

async function saveSecret(value: string) {
    savingSecret.value = true
    try {
        await setWebhookSecrets(value)
        secretInput.value = ''
        secretError.value = undefined
        await load()
    } catch (e) {
        secretError.value = e instanceof Error ? e.message : String(e)
    } finally {
        savingSecret.value = false
    }
}

async function clearDeliveries() {
    await clearWebhookDeliveries()
    await load()
}

const copied = ref(false)
async function copyUrl() {
    if (!status.value?.publicUrl) return
    await navigator.clipboard.writeText(`${status.value.publicUrl}${status.value.path}`)
    copied.value = true
    setTimeout(() => { copied.value = false }, 2000)
}

function chip(delivery: WebhookDelivery): { text: string, kind: string } {
    if (!delivery.verified) return { text: `Rejected ${delivery.status}`, kind: 'chip-error' }
    if (delivery.duplicate) return { text: 'Duplicate', kind: 'chip-warning' }
    if (delivery.response !== 'ok') return { text: `Answered ${delivery.response === 'slow' ? 'too late' : delivery.status}`, kind: 'chip-warning' }
    return { text: 'Handled', kind: 'chip-success' }
}

onMounted(() => {
    void load()
    timer = setInterval(() => void load(), 3000)
})
onUnmounted(() => clearInterval(timer))
</script>

<template>
  <section class="card">
    <h2>Webhooks</h2>
    <p v-if="loadError" class="banner banner-error">{{ loadError }}</p>
    <template v-if="status">
      <div v-if="status.publicUrl" class="webhook-url">
        <span class="muted">Your webhook URL. Give it to Crystal:</span>
        <div class="copy-row">
          <code>{{ status.publicUrl }}{{ status.path }}</code>
          <button type="button" class="button button-secondary" @click="copyUrl">{{ copied ? 'Copied' : 'Copy' }}</button>
        </div>
        <span class="muted delivery-meta">
          <template v-if="status.publicUrlSource === 'env'">From PUBLIC_URL in .env.</template>
          <template v-else-if="status.publicUrlSource === 'ngrok'">
            From the ngrok tunnel to this server (port {{ status.port }}) running on this machine. Free ngrok URLs can
            change when ngrok restarts: update Crystal when it does.
          </template>
          <template v-else>
            From the cloudflared quick tunnel running on this machine. Make sure it points at this server (--url
            http://localhost:{{ status.port }}). Quick tunnel URLs change every time cloudflared starts: update Crystal
            when it does.
          </template>
        </span>
      </div>
      <div v-else-if="!status.detectTunnel" class="webhook-url">
        <span>Crystal sends webhooks from the internet, so they need this server's public HTTPS URL.</span>
        <span class="muted delivery-meta">
          Set PUBLIC_URL in .env to this server's public origin (e.g. https://partner.example.com) to show the webhook
          URL here.
        </span>
      </div>
      <div v-else class="webhook-url">
        <span>Crystal sends webhooks from the internet, so this server needs a public HTTPS URL. Start a tunnel:</span>
        <div class="copy-row">
          <code>cloudflared tunnel --url http://localhost:{{ status.port }}</code>
        </div>
        <span class="muted delivery-meta">or</span>
        <div class="copy-row">
          <code>ngrok http {{ status.port }}</code>
        </div>
        <span class="muted delivery-meta">
          This card finds the tunnel's URL by itself once it's running.
          See <a href="https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/" target="_blank" rel="noopener">Cloudflare's quick tunnels</a>
          (<code>brew install cloudflared</code>) or <a href="https://ngrok.com/docs/getting-started/" target="_blank" rel="noopener">ngrok</a>.
          Using another tunnel? Set PUBLIC_URL in .env. On a hosted server, set PUBLIC_URL and DETECT_TUNNEL=false.
        </span>
      </div>
      <!-- Set: show which key, with Clear. Not set: the input and Save. -->
      <div v-if="status.configured" class="webhook-secret">
        <span>Webhook secret</span>
        <span class="secret-hints">
          <template v-for="(hint, index) in status.keyHints" :key="index"><template v-if="index > 0">, </template><code>whsec_••••{{ hint }}</code></template>
        </span>
        <button type="button" class="button button-secondary" :disabled="savingSecret" @click="saveSecret('')">Clear</button>
        <p v-if="secretError" class="banner banner-error">{{ secretError }}</p>
      </div>
      <form v-else class="webhook-secret" @submit.prevent="saveSecret(secretInput)">
        <label class="field">
          <span>Webhook secret</span>
          <input v-model="secretInput" type="password" autocomplete="off" spellcheck="false" placeholder="whsec_…">
        </label>
        <button type="submit" class="button button-primary" :disabled="savingSecret || secretInput.trim() === ''">Save</button>
        <p v-if="secretError" class="banner banner-error">{{ secretError }}</p>
      </form>
      <p v-if="status.keyCount > 1" class="muted">Either key verifies, so you can switch to a new one without failed checks.</p>
      <p v-if="!status.configured" class="banner banner-warning">
        No webhook secret yet, so every webhook is rejected (503). Paste your webhook secret from Crystal (whsec_…) above.
        While you switch to a new key, enter both, separated by a space.
      </p>

      <hr class="divider">

      <label class="field">
        <span>Answer with</span>
        <select :value="status.testResponse" @change="onTestResponse">
          <option v-for="option in testResponses" :key="option.value" :value="option.value">{{ option.label }}</option>
        </select>
      </label>

      <div v-if="status.deliveries.length > 0" class="deliveries-head">
        <span class="muted">Received ({{ status.deliveries.length }}, newest first)</span>
        <button type="button" class="button button-secondary" @click="clearDeliveries">Clear list</button>
      </div>
      <p v-if="status.deliveries.length === 0" class="muted">Nothing received yet.</p>
      <ul v-else class="deliveries">
        <li v-for="(delivery, index) in status.deliveries" :key="`${delivery.receivedAt}-${index}`" class="delivery">
          <div class="delivery-head">
            <span class="chip" :class="chip(delivery).kind">{{ chip(delivery).text }}</span>
            <strong>{{ delivery.type ?? 'Unverified request' }}</strong>
            <span class="muted delivery-meta">{{ new Date(delivery.receivedAt).toLocaleTimeString() }}</span>
          </div>
          <div class="muted delivery-meta">
            <code>{{ delivery.webhookId ?? 'no webhook-id' }}</code>
            · {{ delivery.signatureCount }} signature{{ delivery.signatureCount === 1 ? '' : 's' }}
            <template v-if="delivery.verifiedWithKey"> · verified with key {{ delivery.verifiedWithKey }}</template>
            <template v-if="delivery.error"> · {{ delivery.error }}</template>
          </div>
          <details>
            <summary class="delivery-meta">Request</summary>
            <pre class="request">{{ delivery.request.method }} {{ delivery.request.url }}
<template v-for="(value, name) in delivery.request.headers" :key="name">{{ name }}: {{ value }}
</template>
{{ delivery.request.body }}</pre>
            <p class="muted delivery-meta">The body is shown as received: the signature covers these exact bytes.</p>
          </details>
          <details v-if="delivery.payload">
            <summary class="delivery-meta">Payload</summary>
            <pre>{{ JSON.stringify(delivery.payload, null, 2) }}</pre>
          </details>
          <p class="muted delivery-meta">Answered {{ delivery.response === 'slow' ? `${delivery.status}, too late` : delivery.status }}</p>
        </li>
      </ul>
    </template>
  </section>
</template>

<script setup lang="ts">
import type { WebhookDelivery, WebhookStatus, WebhookTestResponse } from '../../server/api-types.js'
import { clearWebhookDeliveries, setWebhookTestResponse } from '../api.js'

/** Recent webhooks, for watching Crystal's deliveries. App.vue loads them every few seconds. */
defineProps<{ status?: WebhookStatus }>()
const emit = defineEmits<{ (event: 'changed'): void }>()

const testResponses: { value: WebhookTestResponse, label: string }[] = [
    { value: 'ok', label: '200: handle the event (normal)' },
    { value: 'error', label: '500: fail, Crystal retries' },
    { value: 'gone', label: '410: gone, Crystal stops sending for the link' },
    { value: 'slow', label: 'Too slow: answer after Crystal gives up, Crystal retries' },
    { value: 'redirect', label: '302: redirect, Crystal treats it as a failure' },
]

async function onTestResponse(event: Event) {
    await setWebhookTestResponse((event.target as HTMLSelectElement).value as WebhookTestResponse)
    emit('changed')
}

async function clearDeliveries() {
    await clearWebhookDeliveries()
    emit('changed')
}

function chip(delivery: WebhookDelivery): { text: string, kind: string } {
    if (!delivery.verified) return { text: `Rejected ${delivery.status}`, kind: 'chip-error' }
    if (delivery.duplicate) return { text: 'Duplicate', kind: 'chip-warning' }
    if (delivery.response !== 'ok') return { text: `Answered ${delivery.response === 'slow' ? 'too late' : delivery.status}`, kind: 'chip-warning' }
    return { text: 'Handled', kind: 'chip-success' }
}

</script>

<template>
  <section class="card">
    <h2>Webhooks</h2>
    <template v-if="status">
      <p v-if="!status.configured" class="banner banner-warning">
        No webhook secret yet, so every webhook is rejected (503). Set CRYSTAL_WEBHOOK_SECRET in .env and restart the server.
      </p>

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

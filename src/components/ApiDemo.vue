<script setup lang="ts">
import { reactive, ref } from 'vue'
import { API_CALLS, type ApiCall } from '../../server/api-calls.js'
import type { ApiExchange } from '../../server/api-types.js'
import { callApi } from '../api.js'
import ApiExchangeView from './ApiExchangeView.vue'

const props = defineProps<{ connected: boolean }>()
const emit = defineEmits<{
    /** The server dropped the link (Crystal refused its refresh token) */
    (event: 'disconnected'): void
}>()

/** Shared by every form, so e.g. an externalId typed once fills every call that takes one */
const values = reactive<Record<string, string>>({})
const open = ref<string>()
const sending = ref<string>()
const exchanges = reactive<Record<string, ApiExchange>>({})
const errors = reactive<Record<string, string>>({})

async function send(call: ApiCall) {
    sending.value = call.id
    delete errors[call.id]
    try {
        const exchange = await callApi(call.id, values)
        exchanges[call.id] = exchange
        fillFromResponse(exchange)
    } catch (e) {
        delete exchanges[call.id]
        errors[call.id] = e instanceof Error ? e.message : String(e)
        if (errors[call.id].includes('Link again')) emit('disconnected')
    } finally {
        sending.value = undefined
    }
}

/** After a search, fill publicVesselId with the first pool found, ready for the link call */
function fillFromResponse(exchange: ApiExchange) {
    const body = parseJson(exchange.response?.body) as { vessels?: { publicVesselId?: string }[], vessel?: { publicVesselId?: string } } | undefined
    const publicVesselId = body?.vessels?.[0]?.publicVesselId ?? body?.vessel?.publicVesselId
    if (publicVesselId) values.publicVesselId = publicVesselId
}

function parseJson(text: string | undefined): unknown {
    if (!text) return undefined
    try {
        return JSON.parse(text)
    } catch {
        return undefined
    }
}

</script>

<template>
  <section class="card">
    <h2>API calls</h2>
    <p class="muted">Every Partner API call, one at a time. The <strong>Link a pool</strong> card above uses them the way an integration would.</p>
    <p class="muted">
      {{ props.connected
        ? 'Make a call with the stored access token. This app\'s server sends it to Crystal; the access token never reaches the browser.'
        : 'Link a Crystal account first. Then you can make these calls with its access token.' }}
    </p>
    <ul class="calls">
      <li v-for="call in API_CALLS" :key="call.id" class="call">
        <button type="button" class="call-head" :disabled="!props.connected" :aria-expanded="open === call.id" @click="open = open === call.id ? undefined : call.id">
          <code>{{ call.method }} {{ call.path }}</code>
          <span class="muted">{{ call.summary }}</span>
        </button>

        <form v-if="open === call.id" class="call-form" @submit.prevent="send(call)">
          <label v-for="field in call.fields" :key="field.name" class="call-field">
            <span>{{ field.label }}<span v-if="field.optional" class="muted"> (optional)</span></span>
            <select v-if="field.kind === 'select'" v-model="values[field.name]">
              <option v-for="option in field.options" :key="option" :value="option">{{ option }}</option>
            </select>
            <input v-else v-model="values[field.name]" :inputmode="field.kind === 'integer' ? 'numeric' : undefined" :placeholder="field.placeholder">
          </label>
          <div>
            <button type="submit" class="button button-primary" :disabled="sending !== undefined">{{ sending === call.id ? 'Sending…' : 'Send' }}</button>
          </div>

          <p v-if="errors[call.id]" class="banner banner-error">{{ errors[call.id] }}</p>
          <ApiExchangeView v-if="exchanges[call.id]" :exchange="exchanges[call.id]" />
        </form>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import type { ApiExchange } from '../../server/api-types.js'
import { callApi } from '../api.js'
import ApiExchangeView from './ApiExchangeView.vue'
import QrScanner from './QrScanner.vue'

/**
 * How a real integration links one of its pools to the matching Crystal pool:
 * 1. Start from your pool: your ID and name for it.
 * 2. Find the Crystal pool: search the linked account by name or monitor ID, or scan the monitor's QR code.
 * 3. Pick it: PUT /v1/vessels/:publicVesselId/externalId maps it to your ID, and turns on webhook events for it.
 */
const props = defineProps<{ connected: boolean }>()

/** The fields of a Partner API pool this card shows */
type CrystalPool = {
    publicVesselId: string
    name: string
    type: string
    status: string
    externalId?: string
    externalName?: string
    monitor?: { monitorId: string }
    waterStatus: { color: 'blue' | 'orange' | 'red' | 'gray' }
}

type Step = 'yours' | 'find' | 'linked'

const step = ref<Step>('yours')
const yours = reactive({ externalId: '', externalName: '' })
const method = ref<'search' | 'qr'>('search')
const searchTerm = ref('')
const pastedQr = ref('')
/** The camera is on. Off after a scan until "Scan again", so a code still in view isn't sent over and over. */
const scanning = ref(true)
const results = ref<CrystalPool[]>([])
const nextCursor = ref<string>()
const searched = ref(false)
const busy = ref(false)
const error = ref<string>()
const linked = ref<CrystalPool>()
/** Every call this card made, newest first, to show what a real integration sends */
const calls = ref<{ label: string, exchange: ApiExchange }[]>([])

const canStart = computed(() => yours.externalId.trim() !== '' && yours.externalName.trim() !== '')

function start() {
    if (!canStart.value) return
    error.value = undefined
    step.value = 'find'
}

/** Makes a call through this app's server. Returns the parsed body on 2xx; otherwise sets `error` and returns undefined. */
async function call<T>(label: string, callId: string, values: Record<string, string>): Promise<T | undefined> {
    busy.value = true
    error.value = undefined
    try {
        const exchange = await callApi(callId, values)
        calls.value.unshift({ label, exchange })
        const { response } = exchange
        if (!response) {
            error.value = `Crystal didn't answer: ${exchange.error}`
            return undefined
        }
        const body = parse(response.body)
        if (response.status >= 300) {
            error.value = (body as { error?: { message?: string } } | undefined)?.error?.message ?? `Crystal answered ${response.status}`
            return undefined
        }
        return body as T
    } catch (e) {
        error.value = e instanceof Error ? e.message : String(e)
        return undefined
    } finally {
        busy.value = false
    }
}

async function search(more = false) {
    const term = searchTerm.value.trim()
    if (term === '') return
    const page = await call<{ vessels: CrystalPool[], nextCursor?: string }>(
        `Search for "${term}"`, 'searchVessels', { searchTerm: term, cursor: more ? nextCursor.value ?? '' : '' })
    if (!page) return
    results.value = more ? [...results.value, ...page.vessels] : page.vessels
    nextCursor.value = page.nextCursor
    searched.value = true
}

async function findByQr(qr: string) {
    if (qr.trim() === '') return
    scanning.value = false
    results.value = []
    nextCursor.value = undefined
    searched.value = false
    const found = await call<{ vessel: CrystalPool }>('Find by QR code', 'searchVesselByQR', { qr })
    searched.value = true
    if (found) results.value = [found.vessel]
}

async function pick(pool: CrystalPool) {
    const result = await call<{ vessel: CrystalPool }>(`Link ${pool.name}`, 'linkVessel', {
        publicVesselId: pool.publicVesselId,
        externalId: yours.externalId.trim(),
        externalName: yours.externalName.trim(),
    })
    if (!result) return
    linked.value = result.vessel
    step.value = 'linked'
}

function useMethod(next: 'search' | 'qr') {
    method.value = next
    scanning.value = true
    results.value = []
    nextCursor.value = undefined
    searched.value = false
    error.value = undefined
}

function reset() {
    step.value = 'yours'
    yours.externalId = ''
    yours.externalName = ''
    searchTerm.value = ''
    pastedQr.value = ''
    useMethod('search')
    linked.value = undefined
}

function parse(text: string): unknown {
    try {
        return JSON.parse(text)
    } catch {
        return undefined
    }
}
</script>

<template>
  <section class="card">
    <h2>Link a pool</h2>
    <p v-if="!props.connected" class="muted">Link a Crystal account first. Then you can connect one of your pools to the matching Crystal pool.</p>

    <template v-else>
      <!-- 1. Your pool -->
      <form v-if="step === 'yours'" class="call-form flow" @submit.prevent="start">
        <p class="muted">Start from one of your pools. Crystal keeps your ID with the pool, and shows your name to the account owner.</p>
        <label class="call-field">
          <span>Your pool ID</span>
          <input v-model="yours.externalId" placeholder="e.g. ext-vessel-1042">
        </label>
        <label class="call-field">
          <span>Your name for it</span>
          <input v-model="yours.externalName" placeholder="e.g. Smith Residence">
        </label>
        <div><button type="submit" class="button button-primary" :disabled="!canStart">Find it in Crystal</button></div>
      </form>

      <!-- 2. Find the Crystal pool -->
      <div v-else-if="step === 'find'" class="call-form flow">
        <p class="muted">
          Which Crystal pool is <strong>{{ yours.externalName }}</strong> <code>{{ yours.externalId }}</code>?
          <button type="button" class="link-button" @click="step = 'yours'">Change</button>
        </p>

        <div class="segmented" role="tablist">
          <button type="button" role="tab" :aria-selected="method === 'search'" :class="{ active: method === 'search' }" @click="useMethod('search')">Search by name</button>
          <button type="button" role="tab" :aria-selected="method === 'qr'" :class="{ active: method === 'qr' }" @click="useMethod('qr')">Scan QR code</button>
        </div>

        <form v-if="method === 'search'" class="search-row" @submit.prevent="search()">
          <input v-model="searchTerm" placeholder="Pool name or monitor ID" aria-label="Pool name or monitor ID">
          <button type="submit" class="button button-primary" :disabled="busy || searchTerm.trim() === ''">Search</button>
        </form>

        <template v-else>
          <QrScanner v-if="scanning" @scanned="findByQr" />
          <form class="search-row" @submit.prevent="findByQr(pastedQr)">
            <input v-model="pastedQr" placeholder="Or paste what the QR code says" aria-label="QR code text">
            <button type="submit" class="button button-secondary" :disabled="busy || pastedQr.trim() === ''">Find</button>
          </form>
          <div v-if="!scanning && !busy"><button type="button" class="link-button" @click="useMethod('qr')">Scan again</button></div>
        </template>

        <p v-if="error" class="banner banner-error">{{ error }}</p>
        <p v-if="busy" class="muted">Asking Crystal…</p>

        <p v-if="searched && results.length === 0 && !error" class="muted">No pools found in the linked account.</p>
        <ul v-if="results.length > 0" class="pools">
          <li v-for="pool in results" :key="pool.publicVesselId">
            <button type="button" class="pool" :disabled="busy" @click="pick(pool)">
              <span class="pool-name">
                <span class="status-dot" :class="`status-${pool.waterStatus.color}`" aria-hidden="true" />
                <strong>{{ pool.name }}</strong>
                <span class="muted">{{ pool.type }}</span>
              </span>
              <span class="muted delivery-meta">
                {{ pool.monitor ? `Monitor ${pool.monitor.monitorId}` : 'No monitor' }}
                <template v-if="pool.status !== 'active'"> · {{ pool.status }}</template>
                <template v-if="pool.externalId"> · already linked to {{ pool.externalName ?? pool.externalId }}</template>
              </span>
            </button>
          </li>
        </ul>
        <button v-if="method === 'search' && nextCursor" type="button" class="button button-secondary" :disabled="busy" @click="search(true)">More results</button>
      </div>

      <!-- 3. Linked -->
      <div v-else-if="step === 'linked' && linked" class="call-form flow">
        <p class="banner banner-success">
          Linked <strong>{{ linked.name }}</strong> to <strong>{{ linked.externalName }}</strong> <code>{{ linked.externalId }}</code>.
          Crystal now sends webhook events for it.
        </p>
        <div><button type="button" class="button button-secondary" @click="reset">Link another pool</button></div>
      </div>

      <details v-if="calls.length > 0" class="flow-calls">
        <summary class="delivery-meta">Calls this made ({{ calls.length }})</summary>
        <div v-for="(made, index) in calls" :key="index" class="flow-call">
          <div class="exchange-label">{{ made.label }}</div>
          <ApiExchangeView :exchange="made.exchange" />
        </div>
      </details>
    </template>
  </section>
</template>

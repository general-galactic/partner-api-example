<script setup lang="ts">
import { ref } from 'vue'
import type { ApiExchange } from '../../server/api-types.js'
import { callApi } from '../api.js'
import type { PartnerVessel as CrystalPool, VesselQRSearchResult, VesselSearchResult } from '../../server/crystal/types.js'
import QrScanner from './QrScanner.vue'

/**
 * Finds a pool in the linked Crystal account: by name or monitor ID (POST /v1/vessels/search), or by scanning the
 * monitor's QR code (POST /v1/vessels/search/qr). Emits the pool the user picks.
 */
const props = defineProps<{
    /** The parent is linking a picked pool */
    linking?: boolean
}>()

const emit = defineEmits<{
    (event: 'pick', pool: CrystalPool): void
    /** A call this made, to show what an integration sends */
    (event: 'call', made: { label: string, exchange: ApiExchange }): void
}>()

const method = ref<'search' | 'qr'>('search')
const searchTerm = ref('')
const pastedQr = ref('')
const testMonitorId = ref('')
/** The camera is on. Off after a scan until "Scan again", so a code still in view isn't sent over and over. */
const scanning = ref(true)
const results = ref<CrystalPool[]>([])
const nextCursor = ref<string>()
const searched = ref(false)
const busy = ref(false)
const error = ref<string>()

/** Makes a call through this app's server. Returns the parsed body on 2xx; otherwise sets `error` and returns undefined. */
async function call<T>(label: string, callId: string, values: Record<string, string>): Promise<T | undefined> {
    busy.value = true
    error.value = undefined
    try {
        const exchange = await callApi(callId, values)
        emit('call', { label, exchange })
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
    const page = await call<VesselSearchResult>(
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
    const found = await call<VesselQRSearchResult>('Find by QR code', 'searchVesselByQR', { qr })
    searched.value = true
    if (found) results.value = [found.vessel]
}

function useMethod(next: 'search' | 'qr') {
    method.value = next
    scanning.value = true
    results.value = []
    nextCursor.value = undefined
    searched.value = false
    error.value = undefined
}

/**
 * Testing without a monitor: the text a monitor's QR code holds, for a monitor ID. Crystal only reads the monitor ID
 * (after `s:`); the other fields are placeholders.
 */
function testQrText(monitorId: string): string {
    return `m:1:s:${monitorId}:m:CWM-001:d:2211:bn:Crystal-000000:wi:AABBCCDDEEFF:br:c:r:us:p:123456`
}

function useTestQr() {
    const monitorId = testMonitorId.value.trim()
    if (monitorId !== '') pastedQr.value = testQrText(monitorId)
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
  <div class="call-form flow">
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
      <details class="test-qr">
        <summary class="delivery-meta">No monitor to scan? Make QR text for a monitor ID</summary>
        <form class="search-row" @submit.prevent="useTestQr">
          <input v-model="testMonitorId" placeholder="Monitor ID" aria-label="Monitor ID">
          <button type="submit" class="button button-secondary" :disabled="testMonitorId.trim() === ''">Fill in</button>
        </form>
      </details>
      <div v-if="!scanning && !busy"><button type="button" class="link-button" @click="useMethod('qr')">Scan again</button></div>
    </template>

    <p v-if="error" class="banner banner-error">{{ error }}</p>
    <p v-if="busy" class="muted">Asking Crystal…</p>

    <p v-if="searched && results.length === 0 && !error" class="muted">No pools found in the linked account.</p>
    <ul v-if="results.length > 0" class="pools">
      <li v-for="pool in results" :key="pool.publicVesselId">
        <!-- The whole row links; LINK only shows that it does (a button can't hold another button) -->
        <button type="button" class="pool pool-pick" :disabled="busy || props.linking" @click="emit('pick', pool)">
          <span class="pool-pick-info">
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
          </span>
          <span class="pool-pick-action" aria-hidden="true">Link</span>
        </button>
      </li>
    </ul>
    <button v-if="method === 'search' && nextCursor" type="button" class="button button-secondary" :disabled="busy" @click="search(true)">More results</button>
  </div>
</template>

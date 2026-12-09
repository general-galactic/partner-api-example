<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { ApiExchange, Pool, PoolsStatus, PoolStatusResult } from '../../server/api-types.js'
import { addPool, deletePool, getPools, getPoolStatus, linkPool, unlinkPool } from '../api.js'
import type { PartnerReading, PartnerVessel } from '../../server/crystal/types.js'
import ApiExchangeView from './ApiExchangeView.vue'
import CopyIcon from './CopyIcon.vue'
import CrystalPoolFinder from './CrystalPoolFinder.vue'

/**
 * Your pools, kept in this app's database, and linking them to Crystal pools the way an integration would:
 * 1. Add a pool: it's yours, with your ID and name.
 * 2. Link it: find the Crystal pool by name or QR code and pick it. This app's server sends your ID and name to Crystal
 *    (PUT /v1/vessels/:publicVesselId/externalId) and remembers the link.
 * 3. Open a linked pool to see its water status (GET /v1/vessels/linked/:externalId, by your ID).
 */
/** `lastWebhookAt`: when this server last received a webhook. A vessel.unlinked or partner.revoked changes the pools. */
const props = defineProps<{ connected: boolean, lastWebhookAt?: string }>()

const status = ref<PoolsStatus>()
const selectedId = ref<string>()
const newName = ref('')
const busy = ref(false)
const error = ref<string>()
const poolStatus = ref<PoolStatusResult>()
const loadingStatus = ref(false)
/** Every Partner API call this card made, newest first, to show what an integration sends */
const calls = ref<{ label: string, exchange: ApiExchange }[]>([])

const selected = computed(() => status.value?.pools.find(pool => pool.id === selectedId.value))

onMounted(load)
// Linking or disconnecting a Crystal account changes which pools can be used
watch(() => props.connected, load)
// A webhook can unlink a pool on the server: reload so the page doesn't keep showing it linked
watch(() => props.lastWebhookAt, load)

async function load() {
    try {
        status.value = await getPools()
        // The open pool's water status is only good while it's linked
        if (poolStatus.value && !selected.value?.crystal) poolStatus.value = undefined
    } catch (e) {
        error.value = message(e)
    }
}

async function add() {
    const name = newName.value.trim()
    if (name === '') return
    await run(async () => {
        const pool = await addPool(name)
        newName.value = ''
        await load()
        select(pool)
    })
}

function select(pool: Pool) {
    selectedId.value = pool.id
    error.value = undefined
    poolStatus.value = undefined
    if (isUsable(pool)) void loadStatus()
}

async function link(crystalPool: PartnerVessel) {
    const pool = selected.value
    if (!pool) return
    await run(async () => {
        const result = await linkPool(pool.id, crystalPool.publicVesselId)
        record(`Link ${pool.name} to ${crystalPool.name}`, result.exchanges)
        if (result.error) throw new Error(result.error)
        await load()
        await loadStatus()
    })
}

async function unlink() {
    const pool = selected.value
    if (!pool) return
    await run(async () => {
        const result = await unlinkPool(pool.id)
        record(`Unlink ${pool.name}`, result.exchanges)
        if (result.error) throw new Error(result.error)
        poolStatus.value = undefined
        await load()
    })
}

/** Only unlinked pools can be deleted: the server asks you to unlink a linked one first */
async function remove(pool: Pool) {
    if (!confirm(`Delete ${pool.name}?`)) return
    await run(async () => {
        await deletePool(pool.id)
        if (selectedId.value === pool.id) selectedId.value = undefined
        await load()
    })
}

async function loadStatus() {
    const pool = selected.value
    if (!pool) return
    loadingStatus.value = true
    error.value = undefined
    try {
        const result = await getPoolStatus(pool.id)
        record(`Status of ${pool.name}`, result.exchanges)
        poolStatus.value = result
        if (result.error) {
            error.value = result.error
            await load() // Crystal may have dropped the link, and the server forgot it
        }
    } catch (e) {
        error.value = message(e)
    } finally {
        loadingStatus.value = false
    }
}

async function run(action: () => Promise<void>) {
    busy.value = true
    error.value = undefined
    try {
        await action()
    } catch (e) {
        error.value = message(e)
    } finally {
        busy.value = false
    }
}

function record(label: string, exchanges: ApiExchange[]) {
    for (const exchange of exchanges) calls.value.unshift({ label, exchange })
}

/** Linked through the Crystal account that's connected now, so its tokens can be used for the pool */
function isUsable(pool: Pool): boolean {
    return pool.crystal !== undefined && pool.crystal.linkId === status.value?.linkId
}

const vessel = computed(() => poolStatus.value?.vessel)
const readings = computed(() => poolStatus.value?.readings)

function readingRows(group: Partial<Record<string, PartnerReading>> | undefined): [string, PartnerReading][] {
    return Object.entries(group ?? {}).filter((entry): entry is [string, PartnerReading] => entry[1] !== undefined)
}

const READING_NAMES: Record<string, string> = { ph: 'pH', orp: 'ORP' }
function readingName(key: string): string {
    if (READING_NAMES[key]) return READING_NAMES[key]
    const words = key.replace(/([A-Z])/g, ' $1').toLowerCase()
    return words.charAt(0).toUpperCase() + words.slice(1)
}

function when(date: string | undefined): string {
    return date ? new Date(date).toLocaleString() : 'never'
}

function message(e: unknown): string {
    return e instanceof Error ? e.message : String(e)
}
</script>

<template>
  <section class="card">
    <h2>Your pools</h2>
    <p class="muted">
      Pools in this app's database
      <span v-if="status" class="chip chip-neutral">{{ status.database }}</span>.
      Add one, link it to its Crystal pool, then open it to see its water status.
    </p>

    <div class="pools-layout">
      <div class="pools-list">
        <form class="search-row" @submit.prevent="add">
          <input v-model="newName" placeholder="New pool, e.g. Smith Residence" aria-label="New pool name">
          <button type="submit" class="button button-primary" :disabled="busy || newName.trim() === ''">Add pool</button>
        </form>

        <p v-if="status && status.pools.length === 0" class="muted">No pools yet.</p>
        <ul v-else class="pools">
          <!-- The whole card selects the pool (the name button's ::after covers it); the copy and delete buttons sit above -->
          <li v-for="pool in status?.pools ?? []" :key="pool.id" class="pool pool-card" :class="{ selected: pool.id === selectedId }">
            <span class="pool-name">
              <button type="button" class="pool-select" :aria-pressed="pool.id === selectedId" @click="select(pool)">
                <strong>{{ pool.name }}</strong>
              </button>
              <span v-if="isUsable(pool)" class="chip chip-success">LINKED</span>
              <span v-else-if="pool.crystal" class="chip chip-warning">Linked, old account</span>
            </span>
            <span class="muted delivery-meta">
              <code>{{ pool.id }}</code><CopyIcon :value="pool.id" label="Copy your pool ID" />
              <template v-if="pool.crystal"> · Crystal: {{ pool.crystal.name }}</template>
            </span>
            <button
              v-if="!pool.crystal"
              type="button"
              class="pool-delete"
              :disabled="busy"
              :aria-label="`Delete ${pool.name}`"
              :title="`Delete ${pool.name}`"
              @click="remove(pool)"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m2 0v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V6M10 11v6M14 11v6" />
              </svg>
            </button>
          </li>
        </ul>
      </div>

      <div class="pool-detail">
        <p v-if="!selected" class="muted">Pick a pool.</p>
        <template v-else>
          <div class="pool-detail-head">
            <h3>{{ selected.name }}</h3>
            <span class="muted delivery-meta">Your ID <code>{{ selected.id }}</code><CopyIcon :value="selected.id" label="Copy your pool ID" />, sent to Crystal as externalId</span>
          </div>
          <p v-if="error" class="banner banner-error">{{ error }}</p>

          <!-- Not linked: find the Crystal pool -->
          <template v-if="!selected.crystal">
            <p v-if="!props.connected" class="muted">Link a Crystal account (above) to link this pool to one of its pools.</p>
            <template v-else>
              <p class="muted">Which Crystal pool is this? Find it, then pick it to link them.</p>
              <CrystalPoolFinder :key="selected.id" :linking="busy" @pick="link" @call="made => calls.unshift(made)" />
            </template>
          </template>

          <!-- Linked through an account that's no longer connected -->
          <template v-else-if="!isUsable(selected)">
            <p class="banner banner-warning">
              Linked to <strong>{{ selected.crystal.name }}</strong> through a Crystal account that isn't connected now.
              Unlink it here, then link it again with the connected account.
            </p>
            <div class="detail-actions">
              <button type="button" class="button button-secondary" :disabled="busy" @click="unlink">Unlink</button>
            </div>
          </template>

          <!-- Linked: status -->
          <template v-else>
            <p class="pool-name">
              <span class="chip chip-success">LINKED</span>
              to <strong>{{ selected.crystal.name }}</strong> in Crystal, {{ when(selected.crystal.linkedAt) }}
            </p>
            <p v-if="loadingStatus" class="muted">Asking Crystal for its status…</p>
            <template v-else-if="vessel">
              <div class="water-status">
                <span class="status-dot big" :class="`status-${vessel.waterStatus.color}`" aria-hidden="true" />
                <div>
                  <strong>Water status: {{ vessel.waterStatus.color }}</strong>
                  <div class="muted delivery-meta">
                    <template v-if="vessel.waterStatus.waterTemperature">{{ vessel.waterStatus.waterTemperature.amount }} {{ vessel.waterStatus.waterTemperature.unit }} · </template>
                    last check-in {{ when(vessel.waterStatus.lastUpdatedAt) }}
                    <template v-if="vessel.monitor"> · monitor {{ vessel.monitor.monitorId }}</template>
                  </div>
                </div>
              </div>
              <div v-for="group in (['monitor', 'report'] as const)" :key="group">
                <template v-if="readingRows(readings?.[group]).length > 0">
                  <div class="exchange-label">{{ group === 'monitor' ? 'From the monitor' : 'From the last water report' }}</div>
                  <table class="readings">
                    <tr v-for="[key, reading] in readingRows(readings?.[group])" :key="key">
                      <td><span class="status-dot" :class="`status-${reading.statusColor}`" aria-hidden="true" /> {{ readingName(key) }}</td>
                      <td>{{ reading.amount }} {{ reading.unit }}</td>
                      <td class="muted">{{ reading.status }}</td>
                      <td class="muted">{{ when(reading.date) }}</td>
                    </tr>
                  </table>
                </template>
              </div>
            </template>
            <div class="detail-actions">
              <button type="button" class="button button-secondary" :disabled="busy || loadingStatus" @click="loadStatus">Refresh status</button>
              <button type="button" class="button button-secondary" :disabled="busy" @click="unlink">Unlink</button>
            </div>
          </template>
        </template>
      </div>
    </div>

    <details v-if="calls.length > 0" class="flow-calls">
      <summary class="delivery-meta">Partner API calls this made ({{ calls.length }})</summary>
      <div v-for="(made, index) in calls" :key="index" class="flow-call">
        <div class="exchange-label">{{ made.label }}</div>
        <ApiExchangeView :exchange="made.exchange" />
      </div>
    </details>
  </section>
</template>

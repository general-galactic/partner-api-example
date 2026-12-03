<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import type { ConnectionStatus } from '../server/api-types.js'
import { connectUrl, disconnect, getStatus, onLinkLost } from './api.js'
import ApiDemo from './components/ApiDemo.vue'
import ClientCredentials from './components/ClientCredentials.vue'
import PoolsCard from './components/PoolsCard.vue'
import ResultBanner from './components/ResultBanner.vue'
import WebhookLog from './components/WebhookLog.vue'

const status = ref<ConnectionStatus>()
const loadError = ref<string>()
const busy = ref(false)

async function load() {
    try {
        status.value = await getStatus()
        loadError.value = undefined
    } catch (e) {
        loadError.value = e instanceof Error ? e.message : String(e)
    }
}

async function onDisconnect() {
    busy.value = true
    try {
        await disconnect()
        await load()
    } finally {
        busy.value = false
    }
}

type Tab = 'linking' | 'api-calls' | 'webhooks'
const TABS: { id: Tab, label: string }[] = [
    { id: 'linking', label: 'Linking' },
    { id: 'api-calls', label: 'API calls' },
    { id: 'webhooks', label: 'Webhooks' },
]

/** In the URL hash, so a reload keeps the tab */
const tab = ref<Tab>(tabFromHash())
const webhookCount = ref(0)

function tabFromHash(): Tab {
    const id = location.hash.slice(1)
    return TABS.find(t => t.id === id)?.id ?? 'linking'
}

function selectTab(next: Tab) {
    tab.value = next
    history.replaceState(null, '', next === 'linking' ? location.pathname + location.search : `#${next}`)
}

function onHashChange() {
    tab.value = tabFromHash()
}

onMounted(() => {
    void load()
    onLinkLost(() => void load())
    window.addEventListener('hashchange', onHashChange)
})
onUnmounted(() => window.removeEventListener('hashchange', onHashChange))
</script>

<template>
  <main class="page">
    <header class="header">
      <h1>Pool Partner</h1>
      <p class="subtitle">An example integration with the Crystal Partner API</p>
    </header>

    <p v-if="loadError" class="banner banner-error">Couldn't reach this example's server: {{ loadError }}</p>
    <ResultBanner v-if="status?.lastResult" :result="status.lastResult" />

    <section class="card">
      <h2>Crystal</h2>
      <ClientCredentials v-if="status" :status="status" @changed="load" />
      <template v-if="status?.connected">
        <p class="connected">
          <span class="dot" aria-hidden="true" />
          Connected to <strong>{{ status.account?.name ?? 'a Crystal account' }}</strong>
          <span v-if="status.account" class="muted">({{ status.account.vesselCount }} pools)</span>
        </p>
        <p class="muted">Scopes: {{ status.scopes?.join(', ') }}</p>
        <button type="button" class="button button-secondary" :disabled="busy" @click="onDisconnect">
          Disconnect
        </button>
      </template>
      <template v-else-if="status?.clientId">
        <p class="muted">
          Link your Crystal account to see your pools' water status here. You'll log in to Crystal, pick the account to
          connect, and approve access.
        </p>
        <a class="button button-primary" :href="connectUrl">Link Crystal account</a>
      </template>
    </section>

    <!-- Tabs once an account is linked. Panels stay mounted (v-show), so the webhook count keeps updating and forms
         keep what you typed. -->
    <div v-show="status?.connected" class="tab-panel">
      <nav class="tabs" role="tablist">
        <button
          v-for="t in TABS"
          :key="t.id"
          type="button"
          role="tab"
          class="tab"
          :class="{ active: tab === t.id }"
          :aria-selected="tab === t.id"
          @click="selectTab(t.id)"
        >
          {{ t.label }}<span v-if="t.id === 'webhooks' && webhookCount > 0" class="tab-count">{{ webhookCount }}</span>
        </button>
      </nav>

      <div v-show="tab === 'linking'" class="tab-panel" role="tabpanel">
        <PoolsCard :connected="status?.connected ?? false" />
      </div>

      <div v-show="tab === 'api-calls'" class="tab-panel" role="tabpanel">
        <ApiDemo :connected="status?.connected ?? false" @disconnected="load" />
      </div>

      <div v-show="tab === 'webhooks'" class="tab-panel" role="tabpanel">
        <WebhookLog @count="count => webhookCount = count" />
      </div>
    </div>
  </main>
</template>

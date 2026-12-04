<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { ConnectionStatus, WebhookStatus } from '../server/api-types.js'
import { defaultScopeChoices, scopeChoices } from '../server/example/scopes.js'
import { connectUrl, disconnect, getStatus, getWebhooks, onLinkLost } from './api.js'
import ApiDemo from './components/ApiDemo.vue'
import ClientCredentials from './components/ClientCredentials.vue'
import CrystalRegistration from './components/CrystalRegistration.vue'
import PoolsCard from './components/PoolsCard.vue'
import ResultBanner from './components/ResultBanner.vue'
import WebhookLog from './components/WebhookLog.vue'
import WebhookSecret from './components/WebhookSecret.vue'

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

/** The webhook URL, secret and received webhooks, for the Crystal card and the Webhooks tab. Reloaded every few seconds. */
const webhooks = ref<WebhookStatus>()
const webhookCount = computed(() => webhooks.value?.deliveries.length ?? 0)
let webhookTimer: ReturnType<typeof setInterval> | undefined

async function loadWebhooks() {
    try {
        webhooks.value = await getWebhooks()
    } catch (e) {
        loadError.value = e instanceof Error ? e.message : String(e)
    }
}

/**
 * Once the Partner API, client and webhook secret are all set, the settings fold away behind the gear. They stay open
 * until then, since there's nothing else to do yet. Decided only once both have loaded, so they don't flash open.
 */
const configured = computed(() => Boolean(status.value?.clientId) && webhooks.value?.configured === true)
const settingsOpen = ref(false)
const showSettings = computed(() => status.value !== undefined && webhooks.value !== undefined && (!configured.value || settingsOpen.value))
const webhookUrl = computed(() => webhooks.value?.publicUrl ? webhooks.value.publicUrl + webhooks.value.path : undefined)

function host(url: string): string {
    try {
        return new URL(url).host
    } catch {
        return url
    }
}

/** The scopes to ask for when linking, ticked on the page and remembered in this browser (example only) */
const SCOPES_KEY = 'partner-example-scopes'
const chosenScopes = ref<string[]>(savedScopes())
const linkUrl = computed(() => `${connectUrl}?${new URLSearchParams({ scope: chosenScopes.value.join(' ') }).toString()}`)

function savedScopes(): string[] {
    try {
        const saved: unknown = JSON.parse(localStorage.getItem(SCOPES_KEY) ?? 'null')
        if (Array.isArray(saved)) return scopeChoices.filter(s => saved.includes(s.id)).map(s => s.id)
    } catch {
        // Ignore a bad saved value
    }
    return [...defaultScopeChoices]
}

watch(chosenScopes, scopes => localStorage.setItem(SCOPES_KEY, JSON.stringify(scopes)))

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
    void loadWebhooks()
    webhookTimer = setInterval(() => void loadWebhooks(), 3000)
    onLinkLost(() => void load())
    window.addEventListener('hashchange', onHashChange)
})
onUnmounted(() => {
    clearInterval(webhookTimer)
    window.removeEventListener('hashchange', onHashChange)
})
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
      <div class="card-head">
        <h2>Crystal</h2>
        <button
          v-if="configured"
          type="button"
          class="icon-button"
          :class="{ active: settingsOpen }"
          :aria-expanded="settingsOpen"
          aria-controls="crystal-settings"
          :title="settingsOpen ? 'Hide settings' : 'Settings'"
          @click="settingsOpen = !settingsOpen"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1.08 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
          <span class="sr-only">Settings</span>
        </button>
      </div>
      <!-- Folded: the hosts in use, so a new quick tunnel URL (Crystal needs updating) is still noticed -->
      <p v-if="configured && !settingsOpen" class="muted delivery-meta settings-summary">
        {{ host(status?.apiUrl ?? '') }} · webhooks to
        <template v-if="webhookUrl">{{ host(webhookUrl) }}</template>
        <template v-else>no public URL (start a tunnel or set PUBLIC_URL)</template>
      </p>
      <div v-if="status && webhooks && showSettings" id="crystal-settings">
        <CrystalRegistration :status="status" :webhooks="webhooks" />
        <hr class="divider">
        <ClientCredentials :status="status" @changed="load" />
        <WebhookSecret :webhooks="webhooks" @changed="loadWebhooks" />
        <hr class="divider">
      </div>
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
        <fieldset class="scope-choices">
          <legend class="muted">Ask for these scopes:</legend>
          <label v-for="scope in scopeChoices" :key="scope.id" class="scope-choice">
            <input v-model="chosenScopes" type="checkbox" :value="scope.id">
            <span>
              <code>{{ scope.id }}</code> {{ scope.label }}
              <span class="muted delivery-meta">{{ scope.description }}</span>
            </span>
          </label>
        </fieldset>
        <a v-if="chosenScopes.length > 0" class="button button-primary" :href="linkUrl">Link Crystal account</a>
        <template v-else>
          <button type="button" class="button button-primary" disabled>Link Crystal account</button>
          <p class="muted delivery-meta">Pick at least one scope.</p>
        </template>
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
        <WebhookLog :status="webhooks" @changed="loadWebhooks" />
      </div>
    </div>
  </main>
</template>

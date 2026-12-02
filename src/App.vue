<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { ConnectionStatus } from '../server/api-types.js'
import { connectUrl, disconnect, getStatus } from './api.js'
import ApiDemo from './components/ApiDemo.vue'
import LinkPoolFlow from './components/LinkPoolFlow.vue'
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

onMounted(load)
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
      <template v-else-if="status">
        <p class="muted">
          Link your Crystal account to see your pools' water status here. You'll log in to Crystal, pick the account to
          connect, and approve access.
        </p>
        <a class="button button-primary" :href="connectUrl">Link Crystal account</a>
      </template>
    </section>

    <LinkPoolFlow :connected="status?.connected ?? false" />

    <ApiDemo :connected="status?.connected ?? false" @disconnected="load" />

    <WebhookLog />
  </main>
</template>

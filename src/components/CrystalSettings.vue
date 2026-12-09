<script setup lang="ts">
import type { ConnectionStatus, WebhookStatus } from '../../server/api-types.js'

/** The Partner API, client and webhook keys this server uses, from .env. Only the secrets' last 4 characters are shown. */
defineProps<{ status: ConnectionStatus, webhooks: WebhookStatus }>()
</script>

<template>
  <div class="credentials-summary">
    <p class="muted">From .env (restart the server after changing it):</p>
    <dl class="settings-list">
      <dt>Partner API</dt>
      <dd><code>{{ status.apiUrl }}</code> <span class="muted delivery-meta">CRYSTAL_API_URL</span></dd>
      <dt>Client ID</dt>
      <dd><code>{{ status.clientId }}</code> <span class="muted delivery-meta">CRYSTAL_CLIENT_ID</span></dd>
      <dt>Client secret</dt>
      <dd><code>••••{{ status.clientSecretHint }}</code> <span class="muted delivery-meta">CRYSTAL_CLIENT_SECRET</span></dd>
      <dt>Webhook secret</dt>
      <dd v-if="webhooks.configured">
        <template v-for="(hint, index) in webhooks.keyHints" :key="index"><template v-if="index > 0">, </template><code>whsec_••••{{ hint }}</code></template>
        <span class="muted delivery-meta"> CRYSTAL_WEBHOOK_SECRET</span>
        <p v-if="webhooks.keyCount > 1" class="muted delivery-meta">Either key verifies, so you can switch to a new one without failed checks.</p>
      </dd>
      <dd v-else>
        <p class="muted delivery-meta">
          Not set, so every webhook is rejected (503). Set CRYSTAL_WEBHOOK_SECRET to the whsec_… key Crystal gives you.
          While you switch to a new key, set both, separated by a space.
        </p>
      </dd>
    </dl>
  </div>
</template>

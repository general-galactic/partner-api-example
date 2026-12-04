<script setup lang="ts">
import type { ConnectionStatus, WebhookStatus } from '../../server/api-types.js'
import CopyValue from './CopyValue.vue'

/** The two URLs to enter for your app on Crystal's side: where to send the user back, and where to send webhooks */
defineProps<{ status: ConnectionStatus, webhooks?: WebhookStatus }>()
</script>

<template>
  <div class="registration">
    <p class="muted">Enter these for your app in Crystal:</p>
    <dl class="settings-list">
      <dt>Redirect URI</dt>
      <dd><CopyValue :value="status.redirectUri" /></dd>

      <dt>Webhook URL</dt>
      <dd v-if="!webhooks" class="muted">…</dd>
      <dd v-else-if="webhooks.publicUrl">
        <CopyValue :value="`${webhooks.publicUrl}${webhooks.path}`" />
        <p class="muted delivery-meta">
          <template v-if="webhooks.publicUrlSource === 'env'">From PUBLIC_URL in .env.</template>
          <template v-else-if="webhooks.publicUrlSource === 'ngrok'">
            From the ngrok tunnel to this server (port {{ webhooks.port }}). Free ngrok URLs can change when ngrok
            restarts: update Crystal when it does.
          </template>
          <template v-else>
            From the cloudflared quick tunnel on this machine. Make sure it points at this server (--url
            http://localhost:{{ webhooks.port }}). Quick tunnel URLs change every time cloudflared starts: update
            Crystal when it does.
          </template>
        </p>
      </dd>
      <dd v-else-if="!webhooks.detectTunnel">
        <p class="muted delivery-meta">
          Crystal sends webhooks from the internet, so they need this server's public HTTPS URL. Set PUBLIC_URL in .env
          to this server's public origin (e.g. https://partner.example.com).
        </p>
      </dd>
      <dd v-else>
        <p class="muted delivery-meta">
          Crystal sends webhooks from the internet, so this server needs a public HTTPS URL. Start a tunnel and the URL
          shows up here by itself:
        </p>
        <div class="tunnel-commands">
          <CopyValue :value="`cloudflared tunnel --url http://localhost:${webhooks?.port}`" />
          <CopyValue :value="`ngrok http ${webhooks?.port}`" />
        </div>
        <p class="muted delivery-meta">
          See <a href="https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/" target="_blank" rel="noopener">Cloudflare's quick tunnels</a>
          (<code>brew install cloudflared</code>) or <a href="https://ngrok.com/docs/getting-started/" target="_blank" rel="noopener">ngrok</a>.
          Another tunnel or a hosted server: set PUBLIC_URL in .env (and DETECT_TUNNEL=false when hosted).
        </p>
      </dd>
    </dl>
  </div>
</template>

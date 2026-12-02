<script setup lang="ts">
import type { ApiExchange } from '../../server/api-types.js'

/** One Partner API call as raw HTTP: the request as sent (access token hidden) and Crystal's response. */
defineProps<{ exchange: ApiExchange }>()

function requestText(exchange: ApiExchange): string {
    const { method, url, headers, body } = exchange.request
    return [`${method} ${url}`, ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`), '', body ?? ''].join('\n').trimEnd()
}

function responseHead(exchange: ApiExchange): string {
    const response = exchange.response!
    return [`${response.status} ${response.statusText}`, ...Object.entries(response.headers).map(([name, value]) => `${name}: ${value}`)].join('\n')
}

function responseBody(exchange: ApiExchange): string {
    const body = exchange.response?.body ?? ''
    try {
        return JSON.stringify(JSON.parse(body), null, 2)
    } catch {
        return body
    }
}

function statusKind(status: number): string {
    if (status < 300) return 'chip-success'
    if (status < 500) return 'chip-warning'
    return 'chip-error'
}
</script>

<template>
  <div class="exchange">
    <div class="exchange-label">Request</div>
    <pre class="request">{{ requestText(exchange) }}</pre>
  </div>
  <div v-if="exchange.response" class="exchange">
    <div class="exchange-label">
      Response
      <span class="chip" :class="statusKind(exchange.response.status)">{{ exchange.response.status }}</span>
      <span class="muted">{{ exchange.response.durationMs }} ms</span>
    </div>
    <details>
      <summary class="delivery-meta">Headers</summary>
      <pre class="request">{{ responseHead(exchange) }}</pre>
    </details>
    <pre class="request">{{ responseBody(exchange) || '(no body)' }}</pre>
  </div>
  <p v-else class="banner banner-error">No response: {{ exchange.error }}</p>
</template>

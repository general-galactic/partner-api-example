<script setup lang="ts">
defineProps<{ connected: boolean }>()

/** The Partner API calls this example will demo once they exist. */
const plannedCalls = [
    { route: 'POST /v1/vessels/search', what: 'Find a pool in the linked account by name or monitor ID' },
    { route: 'POST /v1/vessels/search/qr', what: 'Find the pool attached to a scanned monitor QR code' },
    { route: 'PUT /v1/vessels/:publicVesselId/externalId', what: 'Map a Crystal pool to one of yours and turn on webhook events' },
    { route: 'GET /v1/vessels/linked/:externalId', what: 'Water status and readings for a mapped pool' },
]
</script>

<template>
  <section class="card">
    <h2>API calls</h2>
    <p class="muted">
      {{ connected ? 'Coming soon: these are the calls this example will make with the stored access token.' : 'Link a Crystal account first. Then this example will make these calls with its access token.' }}
    </p>
    <ul class="calls">
      <li v-for="call in plannedCalls" :key="call.route">
        <code>{{ call.route }}</code>
        <span class="muted">{{ call.what }}</span>
      </li>
    </ul>
  </section>
</template>

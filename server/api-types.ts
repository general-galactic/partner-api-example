/** Types shared by the example's server and its Vue app. Types only: nothing here reaches the browser bundle. */

import type { DatabaseKind, Pool } from './db/Database.js'
import type { LinkInfo, PartnerReadings, PartnerVessel } from './partner-api.js'

export type { DatabaseKind, Pool, PoolLink } from './db/Database.js'

/** GET /v1/oauth/link's account */
export type LinkedAccount = LinkInfo['account']

/** What happened on the last trip to Crystal, shown once by the app. */
export type LastResult =
    | { kind: 'connected' }
    | { kind: 'code_received', message: string }
    | { kind: 'denied' }
    | { kind: 'error', message: string }

/** GET /api/status. Never includes tokens. */
export type ConnectionStatus = {
    connected: boolean
    account?: LinkedAccount
    scopes?: string[]
    lastResult?: LastResult
    /** The client ID entered on the page. Missing until one is entered. */
    clientId?: string
    /** The last 4 characters of the client secret, never the whole secret */
    clientSecretHint?: string
    /** The redirect URI to register with Crystal for this client */
    redirectUri: string
    /** The Partner API URL entered on the page. Missing until one is entered. */
    apiUrl?: string
    /** CRYSTAL_API_URL from .env, if set, to prefill the Partner API URL */
    defaultApiUrl?: string
    /** Whether the settings and sessions survive a restart: true with DATABASE=sqlite or postgres, false with memory */
    settingsSaved: boolean
}

/**
 * How this example answers webhooks, so you can see what Crystal does with each answer. `ok` is what a real integration
 * does. The others are for testing: Crystal retries `error`, `slow` and `redirect` with backoff, and treats `gone` (410)
 * as "stop sending for this link".
 */
export type WebhookTestResponse = 'ok' | 'error' | 'gone' | 'slow' | 'redirect'

/** A request exactly as this example's server received it */
export type ReceivedRequest = {
    method: string
    /** The URL Crystal called. Behind a tunnel, the tunnel's public host. */
    url: string
    /** Every header, names lowercase. Includes ones your proxy or tunnel added. */
    headers: Record<string, string>
    /** The raw body: these are the bytes the signature covers */
    body: string
}

/** One webhook request this example received, verified or not. */
export type WebhookDelivery = {
    request: ReceivedRequest
    /** The webhook-id header. The same on every retry of one event, so use it to skip duplicates. */
    webhookId: string | null
    receivedAt: string
    /** The event type, once verified */
    type: string | null
    verified: boolean
    /** Why it wasn't verified */
    error?: string
    /** How many v1 signatures came in webhook-signature: two while Crystal signs with an old and a new key */
    signatureCount: number
    /** Which of your keys verified it: 1 is the first key entered */
    verifiedWithKey?: number
    /** Already handled: a retry of an event this example processed */
    duplicate: boolean
    /** The HTTP status this example answered with. `slow` answers after Crystal has given up. */
    status: number
    response: WebhookTestResponse | 'rejected'
    payload?: unknown
}

/** GET /api/webhooks */
export type WebhookStatus = {
    /** Whether a webhook signing key has been entered on the page */
    configured: boolean
    keyCount: number
    /** The last 4 characters of each key, like Crystal's admin shows them, to check they match. Never the whole key. */
    keyHints: string[]
    /** Give Crystal your public HTTPS origin followed by this path */
    path: string
    /** This server's public origin, from PUBLIC_URL or a tunnel running on this machine (ngrok or a cloudflared quick tunnel). Missing if none. */
    publicUrl?: string
    publicUrlSource?: 'env' | 'ngrok' | 'cloudflared'
    /** Whether this server looks for an ngrok or cloudflared tunnel on this machine (DETECT_TUNNEL) */
    detectTunnel: boolean
    /** This server's port, for the tunnel command */
    port: number
    testResponse: WebhookTestResponse
    /** Newest first */
    deliveries: WebhookDelivery[]
}

/** One call to the Partner API, as sent and as answered. The access token is hidden. */
export type ApiExchange = {
    request: {
        method: string
        url: string
        headers: Record<string, string>
        body?: string
    }
    /** Missing when the request never got an answer (network error) */
    response?: {
        status: number
        statusText: string
        headers: Record<string, string>
        /** As received. The page pretty-prints JSON. */
        body: string
        durationMs: number
    }
    error?: string
}

/** GET /api/pools */
export type PoolsStatus = {
    /** Which Database implementation is in use (DATABASE in .env) */
    database: DatabaseKind
    /** The session's Crystal link, to tell pools linked through it from ones linked through an older one */
    linkId?: string
    pools: Pool[]
}

/** Linking or unlinking a pool. `error` is Crystal's reason when it refused; the pool is then unchanged. */
export type PoolResult = {
    pool?: Pool
    error?: string
    exchanges: ApiExchange[]
}

/** GET /api/pools/:poolId/status: the Crystal pool and its latest readings (GET /v1/vessels/linked/:externalId) */
export type PoolStatusResult = {
    pool: Pool
    vessel?: PartnerVessel
    readings?: PartnerReadings
    error?: string
    exchanges: ApiExchange[]
}

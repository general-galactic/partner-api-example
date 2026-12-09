/** Types shared by the example's server and its Vue app. Types only: nothing here reaches the browser bundle. */

import type { DatabaseKind, Pool } from './db/Database.js'
import type { LinkingResult } from './crystal/linking.js'
import type { ApiExchange } from './crystal/partnerApi.js'
import type { LinkedAccount } from './crystal/types.js'
import type { VesselLinkResponse, VesselStatusResponse } from './crystal/vesselLinks.js'

export type { DatabaseKind, Pool, PoolLink } from './db/Database.js'
export type { ApiExchange, LinkedAccount }

/** What happened on the last trip to Crystal, shown once by the app. */
export type LastResult = LinkingResult

/** GET /api/status. Never includes tokens. */
export type ConnectionStatus = {
    connected: boolean
    account?: LinkedAccount
    scopes?: string[]
    lastResult?: LastResult
    /** CRYSTAL_CLIENT_ID */
    clientId: string
    /** The last 4 characters of CRYSTAL_CLIENT_SECRET, never the whole secret */
    clientSecretHint: string
    /** The redirect URI to register with Crystal for this client */
    redirectUri: string
    /** CRYSTAL_API_URL */
    apiUrl: string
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
    /** Which of your keys verified it: 1 is the first key in CRYSTAL_WEBHOOK_SECRET */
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
    /** Whether CRYSTAL_WEBHOOK_SECRET is set */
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

/** GET /api/pools */
export type PoolsStatus = {
    /** Which Database implementation is in use (DATABASE in .env) */
    database: DatabaseKind
    /** The session's Crystal link, to tell pools linked through it from ones linked through an older one */
    linkId?: string
    pools: Pool[]
}

/**
 * The vessel-link routes' answers (server/crystal/vesselLinks.ts), with the Partner API calls they made added for the
 * page to show (server/example/exchanges.ts)
 */
export type PoolResult = VesselLinkResponse & { exchanges: ApiExchange[] }
export type PoolStatusResult = VesselStatusResponse & { exchanges: ApiExchange[] }

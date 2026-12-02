/** Types shared by the example's server and its Vue app. Types only: nothing here reaches the browser bundle. */

export type LinkedAccount = { name: string, accountId: number, color?: string, vesselCount: number }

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
    /** Which of your keys verified it: 1 is the first in CRYSTAL_WEBHOOK_SECRET */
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
    /** Give Crystal your public HTTPS origin followed by this path */
    path: string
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

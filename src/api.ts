import type { ApiExchange, ConnectionStatus, Pool, PoolResult, PoolsStatus, PoolStatusResult, WebhookStatus, WebhookTestResponse } from '../server/api-types.js'

/** The browser only calls this app's own server. It never sees Crystal tokens or the client secret. */
export async function getStatus(): Promise<ConnectionStatus> {
    const response = await fetch('/api/status')
    if (!response.ok) throw new Error(`GET /api/status returned ${response.status}`)
    return await response.json() as ConnectionStatus
}

export async function disconnect(): Promise<void> {
    const response = await fetch('/api/crystal/disconnect', { method: 'POST' })
    if (!response.ok) throw new Error(`POST /api/crystal/disconnect returned ${response.status}`)
}

/** Sets the Partner API URL, client ID and secret. Rejects with the server's message if one is missing or invalid. */
export async function setCredentials(apiUrl: string, clientId: string, clientSecret: string): Promise<void> {
    const response = await fetch('/api/crystal/credentials', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ apiUrl, clientId, clientSecret }),
    })
    if (!response.ok) {
        const body = await response.json().catch(() => undefined) as { error?: string } | undefined
        throw new Error(body?.error ?? `PUT /api/crystal/credentials returned ${response.status}`)
    }
}

export async function clearCredentials(): Promise<void> {
    const response = await fetch('/api/crystal/credentials', { method: 'DELETE' })
    if (!response.ok) throw new Error(`DELETE /api/crystal/credentials returned ${response.status}`)
}

/** A full-page navigation, not fetch: the user has to see Crystal's login and consent pages. */
export const connectUrl = '/api/crystal/connect'

/** The webhooks this example's server received. Only this example has this: it's for watching Crystal's deliveries. */
export async function getWebhooks(): Promise<WebhookStatus> {
    const response = await fetch('/api/webhooks')
    if (!response.ok) throw new Error(`GET /api/webhooks returned ${response.status}`)
    return await response.json() as WebhookStatus
}

export async function clearWebhookDeliveries(): Promise<void> {
    const response = await fetch('/api/webhooks/deliveries', { method: 'DELETE' })
    if (!response.ok) throw new Error(`DELETE /api/webhooks/deliveries returned ${response.status}`)
}

export async function setWebhookTestResponse(testResponse: WebhookTestResponse): Promise<void> {
    const response = await fetch('/api/webhooks/test-response', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ response: testResponse }),
    })
    if (!response.ok) throw new Error(`PUT /api/webhooks/test-response returned ${response.status}`)
}

/** Sets the webhook signing key(s), or clears them with ''. Rejects with the server's message for an invalid key. */
export async function setWebhookSecrets(secrets: string): Promise<void> {
    const response = await fetch('/api/webhooks/secrets', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ secrets }),
    })
    if (!response.ok) {
        const body = await response.json().catch(() => undefined) as { error?: string } | undefined
        throw new Error(body?.error ?? `PUT /api/webhooks/secrets returned ${response.status}`)
    }
}

/**
 * Called when this app's server answers 401: the session has no Crystal link anymore (the server restarted, which
 * forgets sessions and settings, or Crystal stopped accepting the link). The page reloads its status so it doesn't keep
 * showing a link that's gone.
 */
let linkLostListener: (() => void) | undefined
export function onLinkLost(listener: () => void): void {
    linkLostListener = listener
}

function checkLinkLost(response: Response): void {
    if (response.status === 401) linkLostListener?.()
}

/** Asks this app's server to make a Partner API call (server/example/apiCalls.ts) with the stored access token. */
export async function callApi(callId: string, values: Record<string, string>): Promise<ApiExchange> {
    const response = await fetch(`/api/crystal/calls/${callId}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ values }),
    })
    checkLinkLost(response)
    const body = await response.json().catch(() => undefined) as ApiExchange | { error?: string } | undefined
    if (!response.ok) throw new Error((body as { error?: string } | undefined)?.error ?? `POST /api/crystal/calls/${callId} returned ${response.status}`)
    return body as ApiExchange
}

/** Your pools (server/pools.ts), kept in this app's database */
export async function getPools(): Promise<PoolsStatus> {
    return await send<PoolsStatus>('GET', '/api/pools')
}

export async function addPool(name: string): Promise<Pool> {
    return await send<Pool>('POST', '/api/pools', { name })
}

export async function deletePool(poolId: string): Promise<void> {
    await send('DELETE', `/api/pools/${encodeURIComponent(poolId)}`)
}

/** Links your pool to a Crystal pool: this app's server calls Crystal, then remembers the link */
export async function linkPool(poolId: string, publicVesselId: string): Promise<PoolResult> {
    return await send<PoolResult>('POST', `/api/pools/${encodeURIComponent(poolId)}/link`, { publicVesselId })
}

export async function unlinkPool(poolId: string): Promise<PoolResult> {
    return await send<PoolResult>('DELETE', `/api/pools/${encodeURIComponent(poolId)}/link`)
}

export async function getPoolStatus(poolId: string): Promise<PoolStatusResult> {
    return await send<PoolStatusResult>('GET', `/api/pools/${encodeURIComponent(poolId)}/status`)
}

/** Calls this app's server. Throws its { error } message on a non-2xx. */
async function send<T = void>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await fetch(url, {
        method,
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    })
    checkLinkLost(response)
    const result = await response.json().catch(() => undefined) as unknown
    if (!response.ok) throw new Error((result as { error?: string } | undefined)?.error ?? `${method} ${url} returned ${response.status}`)
    return result as T
}

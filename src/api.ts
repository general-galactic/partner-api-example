import type { ConnectionStatus } from '../server/api-types.js'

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

/** A full-page navigation, not fetch: the user has to see Crystal's login and consent pages. */
export const connectUrl = '/api/crystal/connect'

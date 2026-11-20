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

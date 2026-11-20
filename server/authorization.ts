import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * What the partner keeps, server side, between sending the user to Crystal and the redirect back.
 * Crystal's integration requirements: state must be unguessable, tied to this user's session, single use, and short
 * lived. Never put account IDs or other meaningful data in state itself.
 */
export type PendingAuthorization = {
    state: string
    /** PKCE: the secret half. Only its SHA-256 (the challenge) goes to Crystal now; the verifier goes with the code later. */
    codeVerifier: string
    createdAt: number
}

/** How long the user has to log in and approve. Crystal's own authorization requests last 10 minutes. */
export const pendingAuthorizationLifetimeMs = 10 * 60 * 1000

export function startAuthorization(now = Date.now()): PendingAuthorization & { codeChallenge: string } {
    const codeVerifier = randomBytes(32).toString('base64url') // 43 characters, as RFC 7636 requires (43-128)
    return {
        state: randomBytes(32).toString('base64url'),
        codeVerifier,
        codeChallenge: createHash('sha256').update(codeVerifier).digest('base64url'),
        createdAt: now,
    }
}

export type StateCheck = { ok: true } | { ok: false, reason: 'missing' | 'mismatch' | 'expired' }

/**
 * Checks the state Crystal sent back against the one stored in this session. The caller deletes the pending
 * authorization before using the result, whatever it is, so a state can only be used once.
 */
export function checkState(pending: PendingAuthorization | undefined, returnedState: unknown, now = Date.now()): StateCheck {
    if (pending === undefined || typeof returnedState !== 'string') return { ok: false, reason: 'missing' }
    const expected = Buffer.from(pending.state)
    const actual = Buffer.from(returnedState)
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return { ok: false, reason: 'mismatch' }
    if (now - pending.createdAt > pendingAuthorizationLifetimeMs) return { ok: false, reason: 'expired' }
    return { ok: true }
}

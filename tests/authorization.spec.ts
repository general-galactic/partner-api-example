import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { checkState, pendingAuthorizationLifetimeMs, startAuthorization } from '../server/authorization.js'

describe('startAuthorization', () => {
    it('makes an unguessable state and a PKCE verifier whose S256 challenge matches', () => {
        const { state, codeVerifier, codeChallenge } = startAuthorization()

        expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/)
        expect(codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
        expect(codeChallenge).toBe(createHash('sha256').update(codeVerifier).digest('base64url'))
        expect(startAuthorization().state).not.toBe(state)
    })
})

describe('checkState', () => {
    const pending = { ...startAuthorization(1000), codeChallenge: undefined }

    it('accepts the state this session started with', () => {
        expect(checkState(pending, pending.state, 2000)).toEqual({ ok: true })
    })

    it('rejects a redirect with no pending authorization (e.g. a second use)', () => {
        expect(checkState(undefined, pending.state)).toEqual({ ok: false, reason: 'missing' })
    })

    it('rejects a different state', () => {
        expect(checkState(pending, startAuthorization().state, 2000)).toEqual({ ok: false, reason: 'mismatch' })
        expect(checkState(pending, ['a', 'b'], 2000)).toEqual({ ok: false, reason: 'missing' })
    })

    it('rejects an old state', () => {
        expect(checkState(pending, pending.state, 1000 + pendingAuthorizationLifetimeMs + 1)).toEqual({ ok: false, reason: 'expired' })
    })
})

import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkState, CrystalOAuth, grantedScopes, pendingAuthorizationLifetimeMs, startAuthorization } from '../server/crystal/oauth.js'
import type { TokenResponse } from '../server/crystal/types.js'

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

const settings = { apiUrl: 'http://crystal.test', clientId: 'client-1', clientSecret: 'secret-1' }
const oauth = new CrystalOAuth(() => settings, 'http://localhost:5190/api/crystal/callback')

describe('CrystalOAuth', () => {
    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('builds the authorize URL with PKCE and the registered redirect URI', () => {
        const url = new URL(oauth.authorizeUrl('state-1', 'challenge-1'))

        expect(url.origin + url.pathname).toBe('http://crystal.test/v1/oauth/authorize')
        expect(Object.fromEntries(url.searchParams)).toEqual({
            client_id: 'client-1',
            redirect_uri: 'http://localhost:5190/api/crystal/callback',
            response_type: 'code',
            scope: 'vessels:read actions:write',
            state: 'state-1',
            code_challenge: 'challenge-1',
            code_challenge_method: 'S256',
        })
    })

    it('asks for the scopes it is given instead of the default ones', () => {
        const url = new URL(oauth.authorizeUrl('state-1', 'challenge-1', ['vessels:read', 'chemicals:write']))
        expect(url.searchParams.get('scope')).toBe('vessels:read chemicals:write')
    })

    it('exchanges the code with a form post that includes the secret and the PKCE verifier', async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ access_token: 'a' }), { status: 200 }))
        vi.stubGlobal('fetch', fetchMock)

        await oauth.exchangeCode('code-1', 'verifier-1')

        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
        expect(url).toBe('http://crystal.test/v1/oauth/token')
        expect(init.method).toBe('POST')
        expect(Object.fromEntries(new URLSearchParams(init.body as string))).toEqual({
            grant_type: 'authorization_code',
            code: 'code-1',
            redirect_uri: 'http://localhost:5190/api/crystal/callback',
            client_id: 'client-1',
            client_secret: 'secret-1',
            code_verifier: 'verifier-1',
        })
    })

    it('refreshes with the refresh token and the client secret', async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ access_token: 'a2', refresh_token: 'r2' }), { status: 200 }))
        vi.stubGlobal('fetch', fetchMock)

        const tokens = await oauth.refresh('r1')

        expect(tokens).toMatchObject({ access_token: 'a2', refresh_token: 'r2' })
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
        expect(url).toBe('http://crystal.test/v1/oauth/token')
        expect(Object.fromEntries(new URLSearchParams(init.body as string))).toEqual({
            grant_type: 'refresh_token', refresh_token: 'r1', client_id: 'client-1', client_secret: 'secret-1',
        })
    })

    it('reads the OAuth error shape', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'code expired' }), { status: 400 })))
        await expect(oauth.exchangeCode('c', 'v')).rejects.toMatchObject({ status: 400, code: 'invalid_grant', message: 'code expired' })
    })

    it('throws whatever the settings throw when there are none', async () => {
        const unset = new CrystalOAuth(() => { throw new Error('no settings') }, 'http://localhost/cb')
        expect(() => unset.authorizeUrl('s', 'c')).toThrow('no settings')
        await expect(unset.refresh('r')).rejects.toThrow('no settings')
    })
})

describe('grantedScopes', () => {
    it('splits the token response\'s space-separated scope', () => {
        const tokens = { scope: 'vessels:read actions:write' } as TokenResponse
        expect(grantedScopes(tokens)).toEqual(['vessels:read', 'actions:write'])
        expect(grantedScopes({ scope: '' } as TokenResponse)).toEqual([])
    })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../server/config.js'
import { CrystalApiError, CrystalClient } from '../server/crystal.js'

const config = loadConfig({
    CRYSTAL_API_URL: 'http://crystal.test/',
    CRYSTAL_CLIENT_ID: 'client-1',
    CRYSTAL_CLIENT_SECRET: 'secret-1',
    APP_URL: 'http://localhost:5190',
    SESSION_SECRET: 'x',
})
const client = new CrystalClient(config)

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('CrystalClient', () => {
    it('builds the authorize URL with PKCE and the registered redirect URI', () => {
        const url = new URL(client.authorizeUrl('state-1', 'challenge-1'))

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

    it('exchanges the code with a form post that includes the secret and the PKCE verifier', async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ access_token: 'a' }), { status: 200 }))
        vi.stubGlobal('fetch', fetchMock)

        await client.exchangeCode('code-1', 'verifier-1')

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

    it('reads both error shapes', async () => {
        vi.stubGlobal('fetch', vi.fn()
            .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'code expired' }), { status: 400 }))
            .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 'reauth_required', message: 'reconnect' } }), { status: 401 })))

        await expect(client.exchangeCode('c', 'v')).rejects.toMatchObject({ status: 400, code: 'invalid_grant', message: 'code expired' })
        await expect(client.getLink('t')).rejects.toBeInstanceOf(CrystalApiError)
    })

    it('says which settings are missing', () => {
        expect(() => loadConfig({})).toThrow('Missing CRYSTAL_API_URL, CRYSTAL_CLIENT_ID, CRYSTAL_CLIENT_SECRET, APP_URL, SESSION_SECRET')
    })
})

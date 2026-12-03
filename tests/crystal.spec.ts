import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../server/config.js'
import { CrystalApiError, CrystalClient, MissingCredentialsError, normalizeApiUrl } from '../server/crystal.js'

const config = loadConfig({
    APP_URL: 'http://localhost:5190',
    SESSION_SECRET: 'x',
})
const client = new CrystalClient(config)
client.setSettings({ apiUrl: 'http://crystal.test', clientId: 'client-1', clientSecret: 'secret-1' })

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

    it('needs a client ID and secret before linking or calling the token endpoint', async () => {
        const fresh = new CrystalClient(config)
        expect(fresh.clientId).toBeUndefined()
        expect(() => fresh.authorizeUrl('s', 'c')).toThrow(MissingCredentialsError)
        await expect(fresh.refresh('r')).rejects.toBeInstanceOf(MissingCredentialsError)
        fresh.setSettings({ apiUrl: 'https://crystal.test', clientId: 'client-2', clientSecret: 'secret-abcd' })
        expect(fresh.clientId).toBe('client-2')
        expect(fresh.clientSecretHint).toBe('abcd')
        fresh.setSettings(undefined)
        expect(fresh.clientId).toBeUndefined()
    })

    it('reads a Partner API URL as typed', () => {
        expect(normalizeApiUrl(' https://crystal.test/ ')).toBe('https://crystal.test')
        expect(normalizeApiUrl('http://localhost:8083')).toBe('http://localhost:8083')
        expect(normalizeApiUrl('https://example.test/partner/?x=1#y')).toBe('https://example.test/partner')
        expect(normalizeApiUrl('crystal.test')).toBeUndefined()
        expect(normalizeApiUrl('ftp://crystal.test')).toBeUndefined()
        expect(normalizeApiUrl('')).toBeUndefined()
    })

    it('says which settings are missing', () => {
        expect(() => loadConfig({})).toThrow('Missing APP_URL, SESSION_SECRET')
    })
    it('refreshes with the refresh token and the client secret', async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ access_token: 'a2', refresh_token: 'r2' }), { status: 200 }))
        vi.stubGlobal('fetch', fetchMock)

        const tokens = await client.refresh('r1')

        expect(tokens).toMatchObject({ access_token: 'a2', refresh_token: 'r2' })
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
        expect(url).toBe('http://crystal.test/v1/oauth/token')
        expect(Object.fromEntries(new URLSearchParams(init.body as string))).toEqual({
            grant_type: 'refresh_token', refresh_token: 'r1', client_id: 'client-1', client_secret: 'secret-1',
        })
    })

    it('records a call\'s request and response, whatever the status, without the access token', async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response('{"error":{"code":"not_found"}}', { status: 404, statusText: 'Not Found', headers: { 'content-type': 'application/json' } }))
        vi.stubGlobal('fetch', fetchMock)

        const exchange = await client.call('PUT', '/v1/vessels/v1/externalId', 'secret-access-token', { externalId: 'pool-42' })

        const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
        expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret-access-token')
        expect(exchange.request).toMatchObject({ method: 'PUT', url: 'http://crystal.test/v1/vessels/v1/externalId', body: '{"externalId":"pool-42"}' })
        expect(JSON.stringify(exchange)).not.toContain('secret-access-token')
        expect(exchange.response).toMatchObject({ status: 404, statusText: 'Not Found', body: '{"error":{"code":"not_found"}}' })
        expect(exchange.response?.headers['content-type']).toBe('application/json')
    })

    it('records a network failure as an error', async () => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')))
        const exchange = await client.call('GET', '/v1/vessels/linked/x', 't')
        expect(exchange).toMatchObject({ error: 'fetch failed' })
        expect(exchange.response).toBeUndefined()
    })
})

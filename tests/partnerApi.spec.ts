import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ApiExchange } from '../server/crystal/partnerApi.js'
import { CrystalApiError } from '../server/crystal/errors.js'
import { PartnerApi } from '../server/crystal/partnerApi.js'

afterEach(() => {
    vi.unstubAllGlobals()
})

function api() {
    const exchanges: ApiExchange[] = []
    return { exchanges, api: new PartnerApi('http://crystal.test', 'secret-access-token', exchange => exchanges.push(exchange)) }
}

describe('PartnerApi', () => {
    it('sends the call with the access token and returns the parsed body', async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response('{"vessel":{"publicVesselId":"ves_1","name":"Backyard"}}', { status: 200 }))
        vi.stubGlobal('fetch', fetchMock)
        const { api: partnerApi } = api()

        const result = await partnerApi.linkVessel('ves_1', { externalId: 'pool-42', externalName: 'Smith Residence' })

        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
        expect(url).toBe('http://crystal.test/v1/vessels/ves_1/externalId')
        expect(init.method).toBe('PUT')
        expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret-access-token')
        expect(init.body).toBe('{"externalId":"pool-42","externalName":"Smith Residence"}')
        expect(result.vessel).toMatchObject({ publicVesselId: 'ves_1' })
    })

    it('throws Crystal\'s error code, and records the exchange without the access token', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"error":{"code":"not_found","message":"No pool"}}', { status: 404, statusText: 'Not Found', headers: { 'content-type': 'application/json' } })))
        const { api: partnerApi, exchanges } = api()

        await expect(partnerApi.unlinkVessel('pool-42')).rejects.toMatchObject({ status: 404, code: 'not_found', message: 'No pool' })

        expect(exchanges).toHaveLength(1)
        expect(exchanges[0].request).toMatchObject({ method: 'DELETE', url: 'http://crystal.test/v1/vessels/linked/pool-42' })
        expect(JSON.stringify(exchanges)).not.toContain('secret-access-token')
        expect(exchanges[0].response).toMatchObject({ status: 404, statusText: 'Not Found', body: '{"error":{"code":"not_found","message":"No pool"}}' })
        expect(exchanges[0].response?.headers['content-type']).toBe('application/json')
    })

    it('tells a route Crystal doesn\'t have from not_found', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"message":"Route DELETE:/v1/x not found","error":"Not Found","statusCode":404}', { status: 404 })))
        await expect(api().api.unlinkVessel('pool-42')).rejects.toMatchObject({ status: 404, code: 'Not Found' })
    })

    it('records a network failure and throws it as unreachable', async () => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')))
        const { api: partnerApi, exchanges } = api()

        const error: unknown = await partnerApi.getLinkedVessel('x').catch((e: unknown) => e)

        expect(error).toBeInstanceOf(CrystalApiError)
        expect(error).toMatchObject({ status: 0, code: 'unreachable' })
        expect(exchanges[0]).toMatchObject({ error: 'fetch failed' })
        expect(exchanges[0].response).toBeUndefined()
    })
})

import { describe, expect, it } from 'vitest'
import { API_CALLS, ApiCallInputError, buildApiRequest } from '../server/example/apiCalls.js'

const call = (id: string) => API_CALLS.find(c => c.id === id)!

describe('buildApiRequest', () => {
    it('puts body fields in a JSON body, and leaves out empty optional ones', () => {
        expect(buildApiRequest(call('searchVessels'), { searchTerm: ' backyard ', limit: '5', cursor: '' })).toEqual({
            path: '/v1/vessels/search',
            body: { searchTerm: 'backyard', limit: 5 },
        })
    })

    it('substitutes path fields, encoded', () => {
        expect(buildApiRequest(call('linkVessel'), { publicVesselId: 'v 1/2', externalId: 'pool-42', externalName: 'Smith Residence' })).toEqual({
            path: '/v1/vessels/v%201%2F2/externalId',
            body: { externalId: 'pool-42', externalName: 'Smith Residence' },
        })
        expect(buildApiRequest(call('getWaterHistory'), { externalId: 'pool-42', bucket: 'week' })).toEqual({ path: '/v1/vessels/linked/pool-42/water/history/week' })
    })

    it('sends no body for GET and DELETE', () => {
        expect(buildApiRequest(call('unlinkVessel'), { externalId: 'pool-42' })).toEqual({ path: '/v1/vessels/linked/pool-42' })
    })

    it('rejects missing required fields, bad numbers and unknown options', () => {
        expect(() => buildApiRequest(call('linkVessel'), { externalId: 'pool-42' })).toThrow(ApiCallInputError)
        expect(() => buildApiRequest(call('searchVessels'), { searchTerm: 'x', limit: 'ten' })).toThrow('whole number')
        expect(() => buildApiRequest(call('getWaterHistory'), { externalId: 'pool-42', bucket: 'decade' })).toThrow('day, week, month, year')
    })
})

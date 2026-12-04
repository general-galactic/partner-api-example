import type { PartnerApiPath } from '../crystal/types.js'

/**
 * Example only: the calls the API calls tab can make, a form for each. Shared by the server (which builds and sends
 * the request) and the page. No secrets here: the server adds the access token.
 *
 * A real integration calls the PartnerApi methods instead (server/crystal/partnerApi.ts).
 */

export type ApiCallField = {
    name: string
    label: string
    /** Where the value goes: substituted into the path (`{name}`), or a field of the JSON body */
    in: 'path' | 'body'
    optional?: boolean
    kind?: 'text' | 'integer' | 'select'
    options?: readonly string[]
    placeholder?: string
}

export type ApiCall = {
    id: string
    method: 'GET' | 'POST' | 'PUT' | 'DELETE'
    /** As the OpenAPI spec writes it, so a path Crystal doesn't have is a type error */
    path: PartnerApiPath
    summary: string
    fields: ApiCallField[]
}

export const API_CALLS: readonly ApiCall[] = [
    {
        id: 'searchVessels',
        method: 'POST',
        path: '/v1/vessels/search',
        summary: 'Find a pool in the linked account by name or monitor ID',
        fields: [
            { name: 'searchTerm', label: 'Search term', in: 'body', placeholder: 'e.g. backyard' },
            { name: 'limit', label: 'Limit', in: 'body', optional: true, kind: 'integer', placeholder: '20' },
            { name: 'cursor', label: 'Cursor', in: 'body', optional: true, placeholder: 'nextCursor from the previous page' },
        ],
    },
    {
        id: 'searchVesselByQR',
        method: 'POST',
        path: '/v1/vessels/search/qr',
        summary: 'Find the pool attached to a scanned monitor QR code',
        fields: [{ name: 'qr', label: 'QR code text', in: 'body', placeholder: 'Everything the scan read' }],
    },
    {
        id: 'linkVessel',
        method: 'PUT',
        path: '/v1/vessels/{publicVesselId}/externalId',
        summary: 'Map a Crystal pool to one of yours and turn on webhook events',
        fields: [
            { name: 'publicVesselId', label: 'publicVesselId', in: 'path', placeholder: 'From a search' },
            { name: 'externalId', label: 'Your ID for the pool', in: 'body', placeholder: 'e.g. pool-42' },
            { name: 'externalName', label: 'Your name for the pool', in: 'body', placeholder: 'e.g. Smith Residence' },
        ],
    },
    {
        id: 'renameLinkedVessel',
        method: 'PUT',
        path: '/v1/vessels/linked/{externalId}/externalName',
        summary: 'Rename your pool, as the account owner sees it in Crystal',
        fields: [
            { name: 'externalId', label: 'Your ID for the pool', in: 'path' },
            { name: 'externalName', label: 'Your name for the pool', in: 'body' },
        ],
    },
    {
        id: 'getLinkedVessel',
        method: 'GET',
        path: '/v1/vessels/linked/{externalId}',
        summary: 'Water status and readings for a mapped pool',
        fields: [{ name: 'externalId', label: 'Your ID for the pool', in: 'path' }],
    },
    {
        id: 'getWaterHistory',
        method: 'GET',
        path: '/v1/vessels/linked/{externalId}/water/history/{bucket}',
        summary: 'Water history for a mapped pool, like the Crystal app\'s charts',
        fields: [
            { name: 'externalId', label: 'Your ID for the pool', in: 'path' },
            { name: 'bucket', label: 'Period', in: 'path', kind: 'select', options: ['day', 'week', 'month', 'year'] },
        ],
    },
    {
        id: 'unlinkVessel',
        method: 'DELETE',
        path: '/v1/vessels/linked/{externalId}',
        summary: 'Unmap a pool: its webhook events stop',
        fields: [{ name: 'externalId', label: 'Your ID for the pool', in: 'path' }],
    },
]

export class ApiCallInputError extends Error {
}

/** The path and JSON body for a call, from the form's values. Throws ApiCallInputError for a missing or bad value. */
export function buildApiRequest(call: ApiCall, values: Record<string, unknown>): { path: string, body?: Record<string, unknown> } {
    const missing: string[] = []
    const body: Record<string, unknown> = {}
    let path: string = call.path
    for (const field of call.fields) {
        const raw = values[field.name]
        const value = typeof raw === 'string' ? raw.trim() : ''
        if (value === '') {
            if (!field.optional) missing.push(field.label)
            continue
        }
        if (field.kind === 'select' && !field.options?.includes(value)) throw new ApiCallInputError(`${field.label} must be one of ${field.options?.join(', ')}`)
        if (field.in === 'path') {
            path = path.replace(`{${field.name}}`, encodeURIComponent(value))
        } else if (field.kind === 'integer') {
            const number = Number(value)
            if (!Number.isInteger(number)) throw new ApiCallInputError(`${field.label} must be a whole number`)
            body[field.name] = number
        } else {
            body[field.name] = value
        }
    }
    if (missing.length > 0) throw new ApiCallInputError(`Fill in ${missing.join(', ')}`)
    return call.method === 'GET' || call.method === 'DELETE' ? { path } : { path, body }
}

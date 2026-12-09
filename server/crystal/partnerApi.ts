import { CrystalApiError, errorFromResponse } from './errors.js'
import { CRYSTAL_API_VERSION } from './version.js'
import type { LinkedVesselResult, LinkInfo, LinkVesselResult, OkBody, RequestBody, VesselQRSearchResult, VesselSearchResult } from './types.js'

/** One call to the Partner API, as sent and as answered. The access token is hidden. */
export type ApiExchange = {
    request: {
        method: string
        url: string
        headers: Record<string, string>
        body?: string
    }
    /** Missing when the request never got an answer (network error) */
    response?: {
        status: number
        statusText: string
        headers: Record<string, string>
        /** As received */
        body: string
        durationMs: number
    }
    error?: string
}

/**
 * The Crystal Partner API, called with one link's access token. Each method is one endpoint. Throws CrystalApiError
 * when Crystal refuses or doesn't answer.
 *
 * Get one with LinkedAccounts.withApi() (server/crystal/linkedAccounts.ts), which refreshes the access token first if
 * needed, and once more if Crystal rejects it.
 *
 * Crystal calls a pool a "vessel". Your ID for a pool is its `externalId`; Crystal's is its `publicVesselId`.
 */
export class PartnerApi {
    /**
     * `onExchange`: called with each request and response, e.g. to log them. (This example's page shows them.)
     */
    constructor(private readonly apiUrl: string, private readonly accessToken: string, private readonly onExchange?: (exchange: ApiExchange) => void) {}

    /** The linked Crystal account, e.g. to show "Connected to Joe's Pools" */
    getLink(): Promise<LinkInfo> {
        return this.send('GET', '/v1/oauth/link')
    }

    /** Find a pool in the linked account by name or monitor ID. Pages with `cursor`. */
    searchVessels(search: RequestBody<'postVesselsSearchV1'>): Promise<VesselSearchResult> {
        return this.send('POST', '/v1/vessels/search', search)
    }

    /** Find the pool a scanned monitor QR code belongs to. Send the code's text as is: Crystal reads several formats. */
    searchVesselByQR(qr: string): Promise<VesselQRSearchResult> {
        return this.send('POST', '/v1/vessels/search/qr', { qr })
    }

    /**
     * Map a Crystal pool to one of yours. Crystal then sends webhook events for it, with your `externalId`, and you
     * can read it by your ID.
     */
    linkVessel(publicVesselId: string, yours: RequestBody<'putVesselExternalIdV1'>): Promise<LinkVesselResult> {
        return this.send('PUT', `/v1/vessels/${encodeURIComponent(publicVesselId)}/externalId`, yours)
    }

    /** Rename your pool, as the account owner sees it in Crystal */
    renameLinkedVessel(externalId: string, externalName: string): Promise<OkBody<'putVesselLinkedExternalNameV1'>> {
        return this.send('PUT', `/v1/vessels/linked/${encodeURIComponent(externalId)}/externalName`, { externalName })
    }

    /** A mapped pool's water status and latest readings, by your ID. `not_found` once it's no longer mapped. */
    getLinkedVessel(externalId: string): Promise<LinkedVesselResult> {
        return this.send('GET', `/v1/vessels/linked/${encodeURIComponent(externalId)}`)
    }

    /** A mapped pool's water history, like the Crystal app's charts */
    getWaterHistory(externalId: string, bucket: 'day' | 'week' | 'month' | 'year'): Promise<OkBody<'getLinkedVesselWaterHistoryV1'>> {
        return this.send('GET', `/v1/vessels/linked/${encodeURIComponent(externalId)}/water/history/${bucket}`)
    }

    /** Unmap a pool. Its webhook events stop, and Crystal sends vessel.unlinked. `not_found` if it wasn't mapped. */
    async unlinkVessel(externalId: string): Promise<void> {
        await this.send('DELETE', `/v1/vessels/linked/${encodeURIComponent(externalId)}`)
    }

    /** Any Partner API call. The methods above use this; so does the example's API calls tab. */
    async send<T>(method: string, path: string, body?: Record<string, unknown>): Promise<T> {
        const url = `${this.apiUrl}${path}`
        const headers: Record<string, string> = {
            Accept: 'application/json',
            'Accept-Language': 'en-US',
            Authorization: `Bearer ${this.accessToken}`,
            // The version this code and its types are written for (server/crystal/version.ts)
            'Crystal-Version': CRYSTAL_API_VERSION,
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        }
        const bodyText = body === undefined ? undefined : JSON.stringify(body)
        const exchange: ApiExchange = {
            request: { method, url, headers: { ...headers, Authorization: 'Bearer <access token>' }, body: bodyText },
        }

        const started = performance.now()
        let response: Response
        let text: string
        try {
            response = await fetch(url, { method, headers, body: bodyText })
            text = await response.text()
        } catch (e) {
            exchange.error = e instanceof Error ? e.message : String(e)
            this.onExchange?.(exchange)
            throw new CrystalApiError(0, 'unreachable', `Crystal didn't answer: ${exchange.error}`)
        }
        exchange.response = {
            status: response.status,
            statusText: response.statusText,
            headers: Object.fromEntries(response.headers),
            body: text,
            durationMs: Math.round(performance.now() - started),
        }
        this.onExchange?.(exchange)

        const parsed = parseJson(text)
        if (!response.ok) throw errorFromResponse(response.status, parsed, `${method} ${path} returned ${response.status}`)
        return parsed as T
    }
}

function parseJson(text: string): unknown {
    if (text === '') return undefined
    try {
        return JSON.parse(text)
    } catch {
        return undefined
    }
}

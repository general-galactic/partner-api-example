import type { ApiExchange } from './api-types.js'
import { redirectUri, type Config } from './config.js'
import type { LinkInfo, TokenResponse } from './partner-api.js'

export type { LinkInfo, TokenResponse }

/** Scopes this example asks for. Ask only for what your integration uses. */
export const requestedScopes = ['vessels:read', 'actions:write']

export class CrystalApiError extends Error {
    constructor(readonly status: number, readonly code: string, message: string) {
        super(message)
    }
}

/** Which Crystal Partner API to use, and your app's client ID and secret there */
export type CrystalAppSettings = {
    /** The Partner API's base URL, without a trailing slash, e.g. https://partner-api.example.com */
    apiUrl: string
    clientId: string
    clientSecret: string
}

/** Thrown when a call needs the Partner API URL, client ID and secret and none have been entered yet */
export class MissingCredentialsError extends Error {
    constructor() {
        super('Enter the Partner API URL and your client ID and secret first')
    }
}

/**
 * A Partner API base URL as typed: http(s) only, trimmed, without a trailing slash, query or fragment. Undefined if
 * it isn't one.
 */
export function normalizeApiUrl(value: string): string | undefined {
    let url: URL
    try {
        url = new URL(value.trim())
    } catch {
        return undefined
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '')
}

/** Calls to the Crystal Partner API. Runs on the server only: it uses the client secret. */
export class CrystalClient {
    /**
     * Entered on the example's page and kept in memory, so a hosted copy can be pointed at any Partner API and app. A
     * real integration loads them from its config and secret store at startup, and never lets a browser set them.
     */
    private settings?: CrystalAppSettings

    constructor(private readonly config: Config) {}

    get apiUrl(): string | undefined {
        return this.settings?.apiUrl
    }

    get clientId(): string | undefined {
        return this.settings?.clientId
    }

    /** The last 4 characters of the secret, to tell secrets apart without showing them */
    get clientSecretHint(): string | undefined {
        return this.settings?.clientSecret.slice(-4)
    }

    /** Replaces the Partner API URL, client ID and secret, or forgets them (undefined) */
    setSettings(settings: CrystalAppSettings | undefined): void {
        this.settings = settings && { ...settings }
    }

    /** Where to send the user's browser to link their Crystal account. */
    authorizeUrl(state: string, codeChallenge: string): string {
        const url = new URL(`${this.requireSettings().apiUrl}/v1/oauth/authorize`)
        url.search = new URLSearchParams({
            client_id: this.requireSettings().clientId,
            redirect_uri: redirectUri(this.config),
            response_type: 'code',
            scope: requestedScopes.join(' '),
            state,
            code_challenge: codeChallenge,
            code_challenge_method: 'S256',
        }).toString()
        return url.href
    }

    /** Exchanges the single-use code (valid for 10 minutes) for tokens. Server to server, with the client secret. */
    async exchangeCode(code: string, codeVerifier: string): Promise<TokenResponse> {
        return this.post<TokenResponse>('/v1/oauth/token', {
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUri(this.config),
            ...this.credentialFields(),
            code_verifier: codeVerifier,
        })
    }

    /**
     * Gets a new access token and a new refresh token. Refresh tokens rotate: the old one stops working, so save the
     * new one before using the new access token.
     */
    async refresh(refreshToken: string): Promise<TokenResponse> {
        return this.post<TokenResponse>('/v1/oauth/token', {
            grant_type: 'refresh_token',
            refresh_token: refreshToken,
            ...this.credentialFields(),
        })
    }

    /**
     * Calls the Partner API with an access token, and returns the request and the response whatever the status, so the
     * example's page can show both. A real integration would check the status and parse the body instead.
     */
    async call(method: string, path: string, accessToken: string, body?: Record<string, unknown>): Promise<ApiExchange> {
        const url = `${this.requireSettings().apiUrl}${path}`
        const headers: Record<string, string> = {
            Accept: 'application/json',
            'Accept-Language': 'en-US',
            Authorization: `Bearer ${accessToken}`,
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        }
        const bodyText = body === undefined ? undefined : JSON.stringify(body)
        const exchange: ApiExchange = {
            request: { method, url, headers: { ...headers, Authorization: 'Bearer <access token>' }, body: bodyText },
        }
        const started = performance.now()
        try {
            const response = await fetch(url, { method, headers, body: bodyText })
            exchange.response = {
                status: response.status,
                statusText: response.statusText,
                headers: Object.fromEntries(response.headers),
                body: await response.text(),
                durationMs: Math.round(performance.now() - started),
            }
        } catch (e) {
            exchange.error = e instanceof Error ? e.message : String(e)
        }
        return exchange
    }

    /** The linked Crystal account, e.g. to show "Connected to Joe's Pools". */
    async getLink(accessToken: string): Promise<LinkInfo> {
        return this.request<LinkInfo>('/v1/oauth/link', { headers: { Authorization: `Bearer ${accessToken}` } })
    }

    /** Disconnects the link from the partner side. Crystal invalidates all of its tokens. */
    async revoke(refreshToken: string): Promise<void> {
        await this.post('/v1/oauth/revoke', {
            token: refreshToken,
            ...this.credentialFields(),
        })
    }

    private requireSettings(): CrystalAppSettings {
        if (!this.settings) throw new MissingCredentialsError()
        return this.settings
    }

    private credentialFields(): { client_id: string, client_secret: string } {
        const { clientId, clientSecret } = this.requireSettings()
        return { client_id: clientId, client_secret: clientSecret }
    }

    private async post<T>(path: string, form: Record<string, string>): Promise<T> {
        return this.request<T>(path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams(form).toString(),
        })
    }

    private async request<T>(path: string, init: RequestInit): Promise<T> {
        const response = await fetch(`${this.requireSettings().apiUrl}${path}`, {
            ...init,
            headers: { Accept: 'application/json', 'Accept-Language': 'en-US', ...init.headers },
        })
        const body: unknown = await response.json().catch(() => undefined)
        if (!response.ok) {
            throw errorFromResponse(response.status, body, `${init.method ?? 'GET'} ${path} returned ${response.status}`)
        }
        return body as T
    }
}

/**
 * The OAuth endpoints answer with the OAuth error shape ({ error: "invalid_grant", error_description }), and the rest of
 * the API with Crystal's ({ error: { code, message } }).
 */
function errorFromResponse(status: number, body: unknown, fallback: string): CrystalApiError {
    const error = (body as { error?: unknown, error_description?: unknown } | undefined)?.error
    if (typeof error === 'string') {
        const description = (body as { error_description?: unknown }).error_description
        return new CrystalApiError(status, error, typeof description === 'string' ? description : fallback)
    }
    if (typeof error === 'object' && error !== null) {
        const { code, message } = error as { code?: unknown, message?: unknown }
        return new CrystalApiError(status, typeof code === 'string' ? code : 'http_error', typeof message === 'string' ? message : fallback)
    }
    return new CrystalApiError(status, 'http_error', fallback)
}

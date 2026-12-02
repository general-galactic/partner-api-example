import type { ApiExchange } from './api-types.js'
import { redirectUri, type Config } from './config.js'

/** Scopes this example asks for. Ask only for what your integration uses. */
export const requestedScopes = ['vessels:read', 'actions:write']

export type TokenResponse = {
    access_token: string
    expires_in: number
    token_type: string
    scope: string[]
    refresh_token: string
    refresh_token_expires_in: number
    link_id: string
}

export type LinkInfo = {
    link_id: string
    scope: string[]
    account: { name: string, accountId: number, color?: string, vesselCount: number }
}

export class CrystalApiError extends Error {
    constructor(readonly status: number, readonly code: string, message: string) {
        super(message)
    }
}

/** Calls to the Crystal Partner API. Runs on the server only: it uses the client secret. */
export class CrystalClient {
    constructor(private readonly config: Config) {}

    /** Where to send the user's browser to link their Crystal account. */
    authorizeUrl(state: string, codeChallenge: string): string {
        const url = new URL(`${this.config.crystalApiUrl}/v1/oauth/authorize`)
        url.search = new URLSearchParams({
            client_id: this.config.clientId,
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
            client_id: this.config.clientId,
            client_secret: this.config.clientSecret,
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
            client_id: this.config.clientId,
            client_secret: this.config.clientSecret,
        })
    }

    /**
     * Calls the Partner API with an access token, and returns the request and the response whatever the status, so the
     * example's page can show both. A real integration would check the status and parse the body instead.
     */
    async call(method: string, path: string, accessToken: string, body?: Record<string, unknown>): Promise<ApiExchange> {
        const url = `${this.config.crystalApiUrl}${path}`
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
            client_id: this.config.clientId,
            client_secret: this.config.clientSecret,
        })
    }

    private async post<T>(path: string, form: Record<string, string>): Promise<T> {
        return this.request<T>(path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams(form).toString(),
        })
    }

    private async request<T>(path: string, init: RequestInit): Promise<T> {
        const response = await fetch(`${this.config.crystalApiUrl}${path}`, {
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

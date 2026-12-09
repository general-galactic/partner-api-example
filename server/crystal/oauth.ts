import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { errorFromResponse } from './errors.js'
import { requestedScopes } from './scopes.js'
import type { TokenResponse } from './types.js'

/**
 * Linking a Crystal account: OAuth 2.0 authorization code flow with PKCE. Server side only: it uses your client secret.
 *
 * 1. startAuthorization() makes the state and PKCE verifier. Keep them in the user's session.
 * 2. Send the browser to authorizeUrl(). The account owner logs in to Crystal, picks an account and approves.
 * 3. Crystal sends the browser back to your redirect URI with ?code&state. checkState() it, then exchangeCode().
 * 4. Store the tokens and link_id. refresh() before the access token expires; revoke() to disconnect.
 *
 * The routes that do this are in server/linking.ts.
 */

export { requestedScopes }

/** Which Crystal Partner API to use, and your app's client ID and secret there */
export type CrystalAppSettings = {
    /** The Partner API's base URL, without a trailing slash, e.g. https://partner-api.example.com */
    apiUrl: string
    clientId: string
    clientSecret: string
}

/**
 * What the partner keeps, server side, between sending the user to Crystal and the redirect back.
 * Crystal's integration requirements: state must be unguessable, tied to this user's session, single use, and short
 * lived. Never put account IDs or other meaningful data in state itself.
 */
export type PendingAuthorization = {
    state: string
    /** PKCE: the secret half. Only its SHA-256 (the challenge) goes to Crystal now; the verifier goes with the code later. */
    codeVerifier: string
    createdAt: number
}

/** How long the user has to log in and approve. Crystal's own authorization requests last 10 minutes. */
export const pendingAuthorizationLifetimeMs = 10 * 60 * 1000

export function startAuthorization(now = Date.now()): PendingAuthorization & { codeChallenge: string } {
    const codeVerifier = randomBytes(32).toString('base64url') // 43 characters, as RFC 7636 requires (43-128)
    return {
        state: randomBytes(32).toString('base64url'),
        codeVerifier,
        codeChallenge: createHash('sha256').update(codeVerifier).digest('base64url'),
        createdAt: now,
    }
}

export type StateCheck = { ok: true } | { ok: false, reason: 'missing' | 'mismatch' | 'expired' }

/**
 * Checks the state Crystal sent back against the one stored in this session. The caller deletes the pending
 * authorization before using the result, whatever it is, so a state can only be used once.
 */
export function checkState(pending: PendingAuthorization | undefined, returnedState: unknown, now = Date.now()): StateCheck {
    if (pending === undefined || typeof returnedState !== 'string') return { ok: false, reason: 'missing' }
    const expected = Buffer.from(pending.state)
    const actual = Buffer.from(returnedState)
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return { ok: false, reason: 'mismatch' }
    if (now - pending.createdAt > pendingAuthorizationLifetimeMs) return { ok: false, reason: 'expired' }
    return { ok: true }
}

/** Crystal's OAuth endpoints. Throws CrystalApiError when Crystal refuses. */
/** The scopes in a token response. `scope` is space-separated, as in RFC 6749. */
export function grantedScopes(tokens: TokenResponse): string[] {
    return tokens.scope.split(' ').filter(Boolean)
}

export class CrystalOAuth {
    /**
     * `settings`: your Partner API URL, client ID and secret. A real integration reads them from its config and secret
     * store; this example takes them from its page (server/example/settings.ts).
     * `redirectUri`: registered with Crystal for your client. It must match exactly.
     */
    constructor(private readonly settings: () => CrystalAppSettings, readonly redirectUri: string) {}

    get apiUrl(): string {
        return this.settings().apiUrl
    }

    get clientId(): string {
        return this.settings().clientId
    }

    /** Where to send the user's browser to link their Crystal account. */
    authorizeUrl(state: string, codeChallenge: string, scopes: readonly string[] = requestedScopes): string {
        const { apiUrl, clientId } = this.settings()
        const url = new URL(`${apiUrl}/v1/oauth/authorize`)
        url.search = new URLSearchParams({
            client_id: clientId,
            redirect_uri: this.redirectUri,
            response_type: 'code',
            scope: scopes.join(' '),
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
            redirect_uri: this.redirectUri,
            ...this.clientCredentials(),
            code_verifier: codeVerifier,
        })
    }

    /**
     * Gets a new access token and a new refresh token. Refresh tokens rotate: the old one stops working, so save the
     * new one before using the new access token. `invalid_grant` means the link is gone: link again.
     */
    async refresh(refreshToken: string): Promise<TokenResponse> {
        return this.post<TokenResponse>('/v1/oauth/token', {
            grant_type: 'refresh_token',
            refresh_token: refreshToken,
            ...this.clientCredentials(),
        })
    }

    /** Disconnects the link from the partner side. Crystal invalidates all of its tokens and sends partner.revoked. */
    async revoke(refreshToken: string): Promise<void> {
        await this.post('/v1/oauth/revoke', {
            token: refreshToken,
            ...this.clientCredentials(),
        })
    }

    private clientCredentials(): { client_id: string, client_secret: string } {
        const { clientId, clientSecret } = this.settings()
        return { client_id: clientId, client_secret: clientSecret }
    }

    /** The token endpoints take a form post, not JSON */
    private async post<T>(path: string, form: Record<string, string>): Promise<T> {
        const response = await fetch(`${this.settings().apiUrl}${path}`, {
            method: 'POST',
            headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams(form).toString(),
        })
        const body: unknown = await response.json().catch(() => undefined)
        if (!response.ok) throw errorFromResponse(response.status, body, `POST ${path} returned ${response.status}`)
        return body as T
    }
}

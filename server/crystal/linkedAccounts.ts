import type express from 'express'
import { RequestError } from '../http.js'
import { CrystalApiError } from './errors.js'
import { grantedScopes, type CrystalOAuth } from './oauth.js'
import { PartnerApi, type ApiExchange } from './partnerApi.js'
import type { LinkedAccount } from './types.js'

/**
 * A linked Crystal account: what exchangeCode() returned, kept so you can call the API for it later.
 *
 * This example keeps it in the user's session. A real integration stores it in its database, per (your user,
 * link_id): a user can link more than one Crystal account, and background jobs (like handling a webhook) need the
 * tokens too.
 */
export type CrystalConnection = {
    /** The Partner API and client ID the tokens were issued by and to. They only work there, with that client. */
    apiUrl: string
    clientId: string
    linkId: string
    accessToken: string
    accessTokenExpiresAt: number
    /** Rotates: every refresh returns a new one, and the old one stops working */
    refreshToken: string
    scopes: string[]
    account?: LinkedAccount
}

declare module 'express-session' {
    interface SessionData {
        connection: CrystalConnection
    }
}

/** Refresh this long before the access token expires, so it doesn't expire on the way to Crystal */
const ACCESS_TOKEN_MARGIN_MS = 60_000

/** Partner API calls for the session's linked account, with an access token that's kept fresh */
export class LinkedAccounts {
    /** `onExchange`: sees each Partner API request and response, e.g. to log them. (This example's page shows them.) */
    constructor(private readonly oauth: CrystalOAuth, private readonly onExchange?: (req: express.Request, exchange: ApiExchange) => void) {}

    /** The session's link. Throws RequestError 401 without one. */
    connection(req: express.Request): CrystalConnection {
        const { connection } = req.session
        if (!connection) throw new RequestError(401, 'Link a Crystal account first')
        return connection
    }

    /**
     * Calls the Partner API for the session's linked account:
     *
     *     const pool = await linkedAccounts.withApi(req, api => api.getLinkedVessel('pool-42'))
     *
     * Refreshes the access token first if it's about to expire. Crystal can also reject one before it expires (e.g.
     * its signing key changed): its `invalid_token` answer means "refresh and retry", so this does that once.
     * Throws RequestError 401 when there's no link or Crystal no longer accepts it, and CrystalApiError when Crystal
     * refuses the call.
     */
    async withApi<T>(req: express.Request, use: (api: PartnerApi) => Promise<T>): Promise<T> {
        const connection = this.connection(req)
        const onExchange = this.onExchange && ((exchange: ApiExchange) => this.onExchange!(req, exchange))
        const token = await this.accessToken(req, connection)
        try {
            return await use(new PartnerApi(connection.apiUrl, token, onExchange))
        } catch (e) {
            if (!(e instanceof CrystalApiError && e.status === 401 && e.code === 'invalid_token')) throw e
        }
        const refreshed = await this.accessToken(req, connection, { force: true })
        return use(new PartnerApi(connection.apiUrl, refreshed, onExchange))
    }

    /**
     * An access token that's good for at least a minute, refreshing it if needed. A real integration refreshes from
     * one place, under a lock shared by all its servers: two refreshes with the same refresh token look like theft to
     * Crystal, which then revokes the link.
     */
    private async accessToken(req: express.Request, connection: CrystalConnection, options: { force?: boolean } = {}): Promise<string> {
        if (!options.force && connection.accessTokenExpiresAt - ACCESS_TOKEN_MARGIN_MS > Date.now()) return connection.accessToken
        let tokens
        try {
            tokens = await this.oauth.refresh(connection.refreshToken)
        } catch (e) {
            if (e instanceof CrystalApiError && e.code === 'invalid_grant') {
                // The link was revoked, or needs the account owner to approve it again: link again
                delete req.session.connection
                throw new RequestError(401, `Crystal no longer accepts this link's refresh token (${e.message}). Link again.`)
            }
        throw e
        }
        connection.accessToken = tokens.access_token
        connection.accessTokenExpiresAt = Date.now() + tokens.expires_in * 1000
        connection.refreshToken = tokens.refresh_token
        connection.scopes = grantedScopes(tokens)
        req.session.connection = connection
        // Save the new refresh token before using the new access token: the old refresh token no longer works
        await new Promise<void>((resolve, reject) => req.session.save(error => error ? reject(error as Error) : resolve()))
        return connection.accessToken
    }
}

import type express from 'express'
import type { PendingAuthorization } from './authorization.js'
import type { ApiExchange, LastResult, LinkedAccount } from './api-types.js'
import { API_CALLS, ApiCallInputError, buildApiRequest } from './api-calls.js'
import { CrystalApiError, type CrystalClient } from './crystal.js'

/**
 * A linked Crystal account. A real integration stores this in its database, per (your user, link_id), not in a
 * session: a user can link more than one Crystal account, and background jobs need the tokens. Refresh tokens rotate:
 * save the new one every time you refresh.
 */
export type CrystalConnection = {
    /** The Partner API and client ID the tokens were issued by and to. They only work there, with that client. */
    apiUrl: string
    clientId: string
    linkId: string
    accessToken: string
    accessTokenExpiresAt: number
    refreshToken: string
    scopes: string[]
    account?: LinkedAccount
}

declare module 'express-session' {
    interface SessionData {
        pendingAuthorization: PendingAuthorization
        connection: CrystalConnection
        lastResult: LastResult
    }
}

/** Something the browser asked for that can't be done. `status` is the HTTP status to answer with. */
export class RequestError extends Error {
    constructor(readonly status: number, message: string) {
        super(message)
    }
}

/** Refresh this long before the access token expires, so it doesn't expire on the way to Crystal */
const ACCESS_TOKEN_MARGIN_MS = 60_000

/** Partner API calls with the session's Crystal link, refreshing its access token when needed */
export class CrystalCaller {
    constructor(private readonly crystal: CrystalClient) {}

    /** The session's link. Throws RequestError 401 without one. */
    connection(req: express.Request): CrystalConnection {
        const { connection } = req.session
        if (!connection) throw new RequestError(401, 'Link a Crystal account first')
        return connection
    }

    /**
     * Makes a call from server/api-calls.ts with the session's access token. Returns the exchange whatever Crystal
     * answered. Throws RequestError for bad values, no link, or a link Crystal no longer accepts.
     */
    async call(req: express.Request, callId: string, values: Record<string, unknown>): Promise<ApiExchange> {
        const call = API_CALLS.find(c => c.id === callId)
        if (!call) throw new RequestError(404, 'Unknown call')
        const connection = this.connection(req)
        let request: ReturnType<typeof buildApiRequest>
        try {
            request = buildApiRequest(call, values)
        } catch (e) {
            if (e instanceof ApiCallInputError) throw new RequestError(400, e.message)
            throw e
        }
        const token = await this.accessToken(req, connection)
        const exchange = await this.crystal.call(call.method, request.path, token, request.body)
        // Crystal can reject an access token before it expires (e.g. its signing key changed). Its answer says to
        // refresh and retry, so do that once.
        if (errorCode(exchange) !== 'invalid_token') return exchange
        const refreshed = await this.accessToken(req, connection, { force: true })
        return this.crystal.call(call.method, request.path, refreshed, request.body)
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
            tokens = await this.crystal.refresh(connection.refreshToken)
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
        connection.scopes = tokens.scope
        req.session.connection = connection
        // Save the new refresh token before using the new access token: the old refresh token no longer works
        await new Promise<void>((resolve, reject) => req.session.save(error => error ? reject(error as Error) : resolve()))
        return connection.accessToken
    }
}

/** The Partner API's error code ({ error: { code } }) in a 401 answer, if there is one */
function errorCode(exchange: ApiExchange): string | undefined {
    if (exchange.response?.status !== 401) return undefined
    try {
        const code = (JSON.parse(exchange.response.body) as { error?: { code?: unknown } }).error?.code
        return typeof code === 'string' ? code : undefined
    } catch {
        return undefined
    }
}

/** Express route handler that answers RequestError with its status and { error } */
export function handle(route: (req: express.Request, res: express.Response) => Promise<void>): express.RequestHandler {
    return (req, res, next) => {
        route(req, res).catch((e: unknown) => {
            if (e instanceof RequestError) {
                res.status(e.status).json({ error: e.message })
                return
            }
            next(e)
        })
    }
}

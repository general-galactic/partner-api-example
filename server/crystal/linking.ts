import express from 'express'
import type { Database } from '../db/Database.js'
import { CrystalApiError } from './errors.js'
import type { CrystalConnection } from './linkedAccounts.js'
import { checkState, grantedScopes, startAuthorization, type CrystalOAuth, type PendingAuthorization } from './oauth.js'
import { PartnerApi } from './partnerApi.js'

/** What happened on the last trip to Crystal, for the app's page to tell the user (once) */
export type LinkingResult =
    | { kind: 'connected' }
    | { kind: 'denied' }
    | { kind: 'error', message: string }

declare module 'express-session' {
    interface SessionData {
        pendingAuthorization: PendingAuthorization
        linkingResult: LinkingResult
    }
}

/**
 * Linking and disconnecting a Crystal account (see server/crystal/oauth.ts for the steps):
 * - GET /api/crystal/connect: the "Link" button. Sends the browser to Crystal.
 * - GET /api/crystal/callback: your redirect URI. Crystal sends the browser back here.
 * - POST /api/crystal/disconnect: revokes the link.
 *
 * `options.scopes`: the scopes to ask for. Leave it out to ask for requestedScopes (server/crystal/scopes.ts), as a real
 * integration does. This example lets its page pick them.
 */
export function linkingRoutes(oauth: CrystalOAuth, db: Database, options: { scopes?: (req: express.Request) => readonly string[] } = {}): express.Router {
    const router = express.Router()

    /** Step 1: create and remember state + PKCE, then send the browser to Crystal */
    router.get('/api/crystal/connect', (req, res) => {
        const { codeChallenge, ...pending } = startAuthorization()
        const authorizeUrl = oauth.authorizeUrl(pending.state, codeChallenge, options.scopes?.(req))
        req.session.pendingAuthorization = pending
        req.session.save(() => res.redirect(authorizeUrl))
    })

    /** Step 2: Crystal sends the browser back here with ?code&state (or ?error&state) */
    router.get('/api/crystal/callback', async (req, res) => {
        const pending = req.session.pendingAuthorization
        // Single use: forget it before doing anything else
        delete req.session.pendingAuthorization

        const stateCheck = checkState(pending, req.query.state)
        if (!stateCheck.ok) {
            return backToApp(req, res, { kind: 'error', message: `The state didn't check out (${stateCheck.reason}), so this redirect was ignored. Try linking again.` })
        }

        const { code, error } = req.query
        if (typeof code !== 'string') {
            return backToApp(req, res, error === 'access_denied' ? { kind: 'denied' } : { kind: 'error', message: `Crystal returned error=${String(error)}` })
        }

        try {
            // Step 3: exchange the code for tokens, server to server
            const tokens = await oauth.exchangeCode(code, pending!.codeVerifier)
            const connection: CrystalConnection = {
                apiUrl: oauth.apiUrl,
                clientId: oauth.clientId,
                linkId: tokens.link_id,
                accessToken: tokens.access_token,
                accessTokenExpiresAt: Date.now() + tokens.expires_in * 1000,
                refreshToken: tokens.refresh_token,
                scopes: grantedScopes(tokens),
            }
            // Step 4: find out which Crystal account was linked
            connection.account = (await new PartnerApi(connection.apiUrl, connection.accessToken).getLink()).account
            req.session.connection = connection
            backToApp(req, res, { kind: 'connected' })
        } catch (e) {
            if (!(e instanceof CrystalApiError)) console.error(e)
            backToApp(req, res, { kind: 'error', message: e instanceof Error ? e.message : String(e) })
        }
    })

    /** Disconnect: revoke on Crystal's side, then forget the tokens */
    router.post('/api/crystal/disconnect', async (req, res) => {
        const { connection } = req.session
        if (connection) {
            try {
                await oauth.revoke(connection.refreshToken)
            } catch (e) {
                console.error('Revoke failed (forgetting the tokens anyway):', e)
            }
            // Crystal stops sharing the pools: forget which of yours were linked through this link
            await db.clearLink(connection.linkId)
        }
        delete req.session.connection
        res.status(204).end()
    })

    return router
}

/** Back to the app's page, with what happened for it to show */
function backToApp(req: express.Request, res: express.Response, result: LinkingResult): void {
    req.session.linkingResult = result
    req.session.save(() => res.redirect('/'))
}

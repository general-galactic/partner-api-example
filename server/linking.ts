import express from 'express'
import type { LastResult } from './api-types.js'
import { CrystalApiError } from './crystal/errors.js'
import type { CrystalConnection } from './crystal/linkedAccounts.js'
import { checkState, grantedScopes, startAuthorization, type CrystalOAuth, type PendingAuthorization } from './crystal/oauth.js'
import { PartnerApi } from './crystal/partnerApi.js'
import type { Database } from './db/Database.js'
import { defaultScopeChoices, parseScopeChoices } from './example/scopes.js'

declare module 'express-session' {
    interface SessionData {
        pendingAuthorization: PendingAuthorization
        /** What happened on the last trip to Crystal, shown once by the page */
        lastResult: LastResult
    }
}

/**
 * Linking and disconnecting a Crystal account (see server/crystal/oauth.ts for the steps):
 * - GET /api/crystal/connect: the "Link" button. Sends the browser to Crystal. In this example, ?scope= (space-separated)
 *   picks the scopes to ask for; a real integration always asks for the same ones.
 * - GET /api/crystal/callback: your redirect URI. Crystal sends the browser back here.
 * - POST /api/crystal/disconnect: revokes the link.
 */
export function linkingRoutes(oauth: CrystalOAuth, db: Database): express.Router {
    const router = express.Router()

    /** Step 1: create and remember state + PKCE, then send the browser to Crystal */
    router.get('/api/crystal/connect', (req, res) => {
        const { codeChallenge, ...pending } = startAuthorization()
        // Example only: the scopes ticked on the page
        const scopes = req.query.scope === undefined ? defaultScopeChoices : parseScopeChoices(req.query.scope)
        let authorizeUrl: string
        try {
            authorizeUrl = oauth.authorizeUrl(pending.state, codeChallenge, scopes)
        } catch (e) {
            // In this example: no client ID entered yet
            req.session.lastResult = { kind: 'error', message: e instanceof Error ? e.message : String(e) }
            return req.session.save(() => res.redirect('/'))
        }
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
            req.session.lastResult = { kind: 'error', message: `The state didn't check out (${stateCheck.reason}), so this redirect was ignored. Try linking again.` }
            return req.session.save(() => res.redirect('/'))
        }

        const { code, error } = req.query
        if (typeof code !== 'string') {
            req.session.lastResult = error === 'access_denied'
                ? { kind: 'denied' }
                : { kind: 'error', message: `Crystal returned error=${String(error)}` }
            return req.session.save(() => res.redirect('/'))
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
            req.session.lastResult = { kind: 'connected' }
        } catch (e) {
            if (!(e instanceof CrystalApiError)) console.error(e)
            req.session.lastResult = { kind: 'error', message: e instanceof Error ? e.message : String(e) }
        }
        req.session.save(() => res.redirect('/'))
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

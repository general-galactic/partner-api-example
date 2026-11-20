import express from 'express'
import session from 'express-session'
import { checkState, startAuthorization, type PendingAuthorization } from './authorization.js'
import { loadConfig } from './config.js'
import type { ConnectionStatus, LastResult, LinkedAccount } from './api-types.js'
import { CrystalApiError, CrystalClient } from './crystal.js'

/**
 * The example partner's backend. The browser only talks to this server; this server talks to Crystal.
 *
 * Keep here, never in the browser: the client secret, the PKCE code verifier, the state, and the tokens.
 */

/**
 * A linked Crystal account. A real integration stores this in its database, per (your user, link_id), not in a
 * session: a user can link more than one Crystal account, and background jobs need the tokens. Refresh tokens rotate:
 * save the new one every time you refresh.
 */
type CrystalConnection = {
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

const config = loadConfig()
const crystal = new CrystalClient(config)
const app = express()

app.set('trust proxy', 1)
app.use(session({
    name: 'partner_example_session',
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    // The default MemoryStore is fine for an example. Use a real store (Redis, your database) in production.
    cookie: { httpOnly: true, sameSite: 'lax', secure: config.appUrl.startsWith('https:') },
}))

app.get('/api/status', (req, res) => {
    const { connection, lastResult } = req.session
    delete req.session.lastResult
    const status: ConnectionStatus = {
        connected: connection !== undefined,
        account: connection?.account,
        scopes: connection?.scopes,
        lastResult,
    }
    res.json(status)
})

/** Step 1: the "Link" button. Create and remember state + PKCE, then send the browser to Crystal. */
app.get('/api/crystal/connect', (req, res) => {
    const { codeChallenge, ...pending } = startAuthorization()
    req.session.pendingAuthorization = pending
    req.session.save(() => res.redirect(crystal.authorizeUrl(pending.state, codeChallenge)))
})

/** Step 2: Crystal sends the browser back here with ?code&state (or ?error&state). */
app.get('/api/crystal/callback', async (req, res) => {
    const pending = req.session.pendingAuthorization
    // Single use: forget it before doing anything else
    delete req.session.pendingAuthorization

    const stateCheck = checkState(pending, req.query.state)
    if (!stateCheck.ok) {
        req.session.lastResult = { kind: 'error', message: `The state didn't check out (${stateCheck.reason}), so this redirect was ignored. Try linking again.` }
        return res.redirect('/')
    }

    const { code, error } = req.query
    if (typeof code !== 'string') {
        req.session.lastResult = error === 'access_denied'
            ? { kind: 'denied' }
            : { kind: 'error', message: `Crystal returned error=${String(error)}` }
        return res.redirect('/')
    }

    try {
        // Step 3: exchange the code for tokens, server to server
        const tokens = await crystal.exchangeCode(code, pending!.codeVerifier)
        const connection: CrystalConnection = {
            linkId: tokens.link_id,
            accessToken: tokens.access_token,
            accessTokenExpiresAt: Date.now() + tokens.expires_in * 1000,
            refreshToken: tokens.refresh_token,
            scopes: tokens.scope,
        }
        // Step 4: find out which Crystal account was linked
        connection.account = (await crystal.getLink(tokens.access_token)).account
        req.session.connection = connection
        req.session.lastResult = { kind: 'connected' }
    } catch (e) {
        if (e instanceof CrystalApiError && e.status === 404) {
            // The Partner API is still being built: /v1/oauth/token doesn't exist yet
            req.session.lastResult = {
                kind: 'code_received',
                message: `Crystal approved the link and returned a code ending in …${code.slice(-6)}, but this Crystal server has no /v1/oauth/token yet, so it can't be exchanged for tokens.`,
            }
        } else {
            console.error(e)
            req.session.lastResult = { kind: 'error', message: e instanceof Error ? e.message : String(e) }
        }
    }
    req.session.save(() => res.redirect('/'))
})

/** Disconnect: revoke on Crystal's side, then forget the tokens. */
app.post('/api/crystal/disconnect', async (req, res) => {
    const { connection } = req.session
    if (connection) {
        try {
            await crystal.revoke(connection.refreshToken)
        } catch (e) {
            console.error('Revoke failed (forgetting the tokens anyway):', e)
        }
    }
    delete req.session.connection
    res.status(204).end()
})

app.listen(config.port, () => {
    console.log(`Example partner server on http://localhost:${config.port} (open ${config.appUrl})`)
})

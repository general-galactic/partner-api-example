import express from 'express'
import session from 'express-session'
import { checkState, startAuthorization, type PendingAuthorization } from './authorization.js'
import { loadConfig } from './config.js'
import type { ConnectionStatus, LastResult, LinkedAccount, WebhookStatus } from './api-types.js'
import { API_CALLS, ApiCallInputError, buildApiRequest } from './api-calls.js'
import { CrystalApiError, CrystalClient } from './crystal.js'
import { isWebhookTestResponse, WebhookReceiver, type CrystalWebhookEvent } from './webhooks.js'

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

/** Refresh this long before the access token expires, so it doesn't expire on the way to Crystal */
const ACCESS_TOKEN_MARGIN_MS = 60_000

/**
 * An access token that's good for at least a minute, refreshing it if needed. A real integration refreshes from one
 * place, under a lock shared by all its servers: two refreshes with the same refresh token look like theft to Crystal,
 * which then revokes the link.
 */
async function accessToken(req: express.Request, connection: CrystalConnection): Promise<string> {
    if (connection.accessTokenExpiresAt - ACCESS_TOKEN_MARGIN_MS > Date.now()) return connection.accessToken
    const tokens = await crystal.refresh(connection.refreshToken)
    connection.accessToken = tokens.access_token
    connection.accessTokenExpiresAt = Date.now() + tokens.expires_in * 1000
    connection.refreshToken = tokens.refresh_token
    connection.scopes = tokens.scope
    req.session.connection = connection
    // Save the new refresh token before using the new access token: the old refresh token no longer works
    await new Promise<void>((resolve, reject) => req.session.save(error => error ? reject(error as Error) : resolve()))
    return connection.accessToken
}

/** The page's API calls (server/api-calls.ts). Answers with the whole exchange, whatever Crystal's status. */
app.post('/api/crystal/calls/:callId', express.json(), async (req, res) => {
    const call = API_CALLS.find(c => c.id === req.params.callId)
    if (!call) {
        res.status(404).json({ error: 'Unknown call' })
        return
    }
    const { connection } = req.session
    if (!connection) {
        res.status(401).json({ error: 'Link a Crystal account first' })
        return
    }

    let request: ReturnType<typeof buildApiRequest>
    try {
        request = buildApiRequest(call, (req.body as { values?: Record<string, unknown> } | undefined)?.values ?? {})
    } catch (e) {
        if (!(e instanceof ApiCallInputError)) throw e
        res.status(400).json({ error: e.message })
        return
    }

    let token: string
    try {
        token = await accessToken(req, connection)
    } catch (e) {
        if (e instanceof CrystalApiError && e.code === 'invalid_grant') {
            // The link was revoked, or needs the account owner to approve it again: link again
            delete req.session.connection
            res.status(401).json({ error: `Crystal no longer accepts this link's refresh token (${e.message}). Link again.` })
            return
        }
        throw e
    }
    res.json(await crystal.call(call.method, request.path, token, request.body))
})

/**
 * Handles a verified, new webhook event. Called once per event, after duplicates are skipped. Keep it fast: a real
 * integration saves the event or queues a job here, and does the slow work (like calling the API for the latest
 * readings) afterwards.
 */
function handleWebhookEvent(event: CrystalWebhookEvent): void {
    switch (event.type) {
        case 'vessel.status_changed':
            // A pool you mapped (PUT /v1/vessels/:publicVesselId/externalId) has a new water status
            console.log('Webhook: a pool\'s status changed', event)
            break
        case 'vessel.unlinked':
            // The pool is no longer shared with you: stop showing its data
            console.log('Webhook: a pool was unlinked', event)
            break
        case 'partner.revoked':
            // The account owner disconnected your app: mark the link disconnected and ask the user to link again
            console.log('Webhook: access was revoked', event)
            break
        case 'webhook.test':
            // Sent from Crystal to check your receiver. Nothing to do: answering 2xx is the test.
            console.log('Webhook: test event received', event)
            break
        default:
            // Crystal may add event types. Accept them (answer 2xx) and ignore them.
            console.log(`Webhook: ignoring ${event.type}`)
    }
}

const WEBHOOK_PATH = '/api/webhooks/crystal'
const webhooks = new WebhookReceiver(config.webhookSecrets, handleWebhookEvent)
/** How long `slow` waits before answering: longer than Crystal waits for an answer */
const SLOW_RESPONSE_MS = 15_000

/**
 * Crystal's webhooks. Crystal POSTs from the internet, so this needs a public HTTPS URL (see the README).
 * express.raw keeps the exact bytes: the signature covers the body as sent, not as re-serialized.
 */
app.post(WEBHOOK_PATH, express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
    // trust proxy (above) makes req.protocol and the host the public ones when behind a tunnel or load balancer
    const delivery = webhooks.receive(body, req.headers, { method: req.method, url: `${req.protocol}://${req.get('host')}${req.originalUrl}` })
    if (!delivery.verified) {
        console.warn(`Webhook rejected (${delivery.status}): ${delivery.error}`)
    }
    switch (delivery.response) {
        case 'slow':
            setTimeout(() => res.status(delivery.status).end(), SLOW_RESPONSE_MS)
            return
        case 'redirect':
            res.redirect(delivery.status, '/')
            return
        default:
            res.status(delivery.status).end()
    }
})

/** The example's page shows recent webhooks. A real integration has nothing like this. */
app.get('/api/webhooks', (_req, res) => {
    const status: WebhookStatus = {
        configured: webhooks.keyCount > 0,
        keyCount: webhooks.keyCount,
        path: WEBHOOK_PATH,
        testResponse: webhooks.testResponse,
        deliveries: webhooks.deliveries,
    }
    res.json(status)
})

/** Testing: choose how the webhook endpoint answers, to see how Crystal retries and pauses. */
app.put('/api/webhooks/test-response', express.json(), (req, res) => {
    const response: unknown = (req.body as { response?: unknown } | undefined)?.response
    if (!isWebhookTestResponse(response)) {
        res.status(400).json({ error: 'response must be ok, error, gone, slow or redirect' })
        return
    }
    webhooks.testResponse = response
    res.status(204).end()
})

app.listen(config.port, () => {
    console.log(`Example partner server on http://localhost:${config.port} (open ${config.appUrl})`)
})

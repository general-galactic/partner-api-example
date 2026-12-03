import express from 'express'
import session from 'express-session'
import { checkState, startAuthorization } from './authorization.js'
import { loadConfig, redirectUri } from './config.js'
import type { ConnectionStatus, WebhookStatus } from './api-types.js'
import { CrystalApiError, CrystalClient, MissingCredentialsError, normalizeApiUrl } from './crystal.js'
import { openDatabase } from './db/Database.js'
import { DatabaseSessionStore, SESSION_LIFETIME_MS } from './db/DatabaseSessionStore.js'
import { poolRoutes } from './pools.js'
import { findPublicUrl } from './publicUrl.js'
import { CrystalCaller, handle, type CrystalConnection } from './session.js'
import { loadSavedSettings, saveCrystalSettings, saveWebhookSecrets } from './settings.js'
import { InvalidWebhookSecretError, isWebhookTestResponse, parseWebhookSecrets, WebhookReceiver, type CrystalWebhookEvent } from './webhooks.js'

/**
 * The example partner's backend. The browser only talks to this server; this server talks to Crystal.
 *
 * Keep here, never in the browser: the client secret, the PKCE code verifier, the state, and the tokens.
 */

const config = loadConfig()
const crystal = new CrystalClient(config)
const caller = new CrystalCaller(crystal)
const db = await openDatabase(config.database)
const app = express()

app.set('trust proxy', 1)
app.use(session({
    name: 'partner_example_session',
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    // In the example's database, so a restart doesn't drop your Crystal link (with sqlite or postgres)
    store: new DatabaseSessionStore(db),
    rolling: true,
    cookie: { httpOnly: true, sameSite: 'lax', secure: config.appUrl.startsWith('https:'), maxAge: SESSION_LIFETIME_MS },
}))

// Tokens only work with the Partner API and client they were issued by: after either changes on the page, forget a
// link made with the old ones. A real integration has one of each, so it never needs this.
app.use((req, _res, next) => {
    const { connection } = req.session
    if (connection && (connection.apiUrl !== crystal.apiUrl || connection.clientId !== crystal.clientId)) {
        delete req.session.connection
    }
    next()
})

app.get('/api/status', (req, res) => {
    const { connection, lastResult } = req.session
    delete req.session.lastResult
    const status: ConnectionStatus = {
        connected: connection !== undefined,
        account: connection?.account,
        scopes: connection?.scopes,
        lastResult,
        apiUrl: crystal.apiUrl,
        clientId: crystal.clientId,
        clientSecretHint: crystal.clientSecretHint,
        redirectUri: redirectUri(config),
        defaultApiUrl: config.crystalApiUrl,
        settingsSaved: db.kind !== 'memory',
    }
    res.json(status)
})

/**
 * Sets the Partner API URL, client ID and secret from the page, and saves them in the database (server/settings.ts).
 * Only this example does this: a real integration loads them from its config and secret store.
 */
app.put('/api/crystal/credentials', express.json(), handle(async (req, res) => {
    const body = req.body as { apiUrl?: unknown, clientId?: unknown, clientSecret?: unknown } | undefined
    const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''
    const apiUrl = normalizeApiUrl(text(body?.apiUrl))
    const clientId = text(body?.clientId)
    const clientSecret = text(body?.clientSecret)
    if (apiUrl === undefined) {
        res.status(400).json({ error: 'Enter the Partner API URL, starting with https:// (or http:// locally)' })
        return
    }
    if (clientId === '' || clientSecret === '') {
        res.status(400).json({ error: 'Enter both the client ID and the client secret' })
        return
    }
    crystal.setSettings({ apiUrl, clientId, clientSecret })
    await saveCrystalSettings(db, { apiUrl, clientId, clientSecret })
    res.status(204).end()
}))

/** Forgets the Partner API URL, client ID and secret. Links made with them stop working in this example. */
app.delete('/api/crystal/credentials', handle(async (_req, res) => {
    crystal.setSettings(undefined)
    await saveCrystalSettings(db, undefined)
    res.status(204).end()
}))

/** Step 1: the "Link" button. Create and remember state + PKCE, then send the browser to Crystal. */
app.get('/api/crystal/connect', (req, res) => {
    if (crystal.clientId === undefined) {
        req.session.lastResult = { kind: 'error', message: new MissingCredentialsError().message }
        req.session.save(() => res.redirect('/'))
        return
    }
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
            apiUrl: crystal.apiUrl!,
            clientId: crystal.clientId!,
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
        // Crystal stops sharing the pools: forget which of yours were linked through this link
        await db.clearLink(connection.linkId)
    }
    delete req.session.connection
    res.status(204).end()
})

/** The API calls card (server/api-calls.ts). Answers with the whole exchange, whatever Crystal's status. */
app.post('/api/crystal/calls/:callId', express.json(), handle(async (req, res) => {
    const values = (req.body as { values?: Record<string, unknown> } | undefined)?.values ?? {}
    res.json(await caller.call(req, String(req.params.callId), values))
}))

/** Your pools, and linking them to Crystal pools (server/pools.ts) */
app.use('/api/pools', poolRoutes(db, caller))

/**
 * Handles a verified, new webhook event. Called once per event, after duplicates are skipped. Keep it fast: a real
 * integration saves the event or queues a job here, and does the slow work (like calling the API for the latest
 * readings) afterwards.
 */
async function handleWebhookEvent(event: CrystalWebhookEvent): Promise<void> {
    const data = (typeof event.data === 'object' && event.data !== null ? event.data : {}) as { linkId?: unknown, externalId?: unknown }
    switch (event.type) {
        case 'vessel.status_changed':
            // A pool you mapped (PUT /v1/vessels/:publicVesselId/externalId) has a new water status
            console.log('Webhook: a pool\'s status changed', event)
            break
        case 'vessel.unlinked':
            // The pool is no longer shared with you: forget the link. data.externalId is your pool's ID.
            console.log('Webhook: a pool was unlinked', event)
            if (typeof data.externalId === 'string') {
                const pool = await db.getPool(data.externalId)
                if (pool?.crystal && pool.crystal.linkId === data.linkId) await db.setPoolLink(pool.id, null)
            }
            break
        case 'partner.revoked':
            // The account owner disconnected your app: forget its pools' links, and ask the user to link again
            console.log('Webhook: access was revoked', event)
            if (typeof data.linkId === 'string') await db.clearLink(data.linkId)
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
// No key until one is entered on the page (PUT /api/webhooks/secrets), or loaded from the database at startup
const webhooks = new WebhookReceiver([], event => {
    // Answered already (2xx); errors here are this example's, not Crystal's to retry
    handleWebhookEvent(event).catch((e: unknown) => console.error('Handling a webhook failed:', e))
})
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
app.get('/api/webhooks', handle(async (_req, res) => {
    const publicUrl = await findPublicUrl(config.publicUrl, config.detectTunnel, config.port)
    const status: WebhookStatus = {
        configured: webhooks.keyCount > 0,
        keyCount: webhooks.keyCount,
        keyHints: webhooks.keyHints,
        path: WEBHOOK_PATH,
        publicUrl: publicUrl?.url,
        publicUrlSource: publicUrl?.source,
        detectTunnel: config.detectTunnel,
        port: config.port,
        testResponse: webhooks.testResponse,
        deliveries: webhooks.deliveries,
    }
    res.json(status)
}))

/**
 * Sets the webhook signing keys from the page: one whsec_… key, or two separated by a space while you switch keys. An
 * empty value clears them. The keys are never sent back, only their last 4 characters.
 */
app.put('/api/webhooks/secrets', express.json(), handle(async (req, res) => {
    const value: unknown = (req.body as { secrets?: unknown } | undefined)?.secrets
    if (typeof value !== 'string') {
        res.status(400).json({ error: 'secrets must be a string' })
        return
    }
    const secrets = parseWebhookSecrets(value)
    try {
        webhooks.setSecrets(secrets)
    } catch (e) {
        if (!(e instanceof InvalidWebhookSecretError)) throw e
        res.status(400).json({ error: e.message })
        return
    }
    await saveWebhookSecrets(db, secrets)
    res.status(204).end()
}))

/** Empties the page's list of received webhooks */
app.delete('/api/webhooks/deliveries', (_req, res) => {
    webhooks.clearDeliveries()
    res.status(204).end()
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

await loadSavedSettings(db, crystal, webhooks)

app.listen(config.port, () => {
    console.log(`Example partner server on http://localhost:${config.port} (open ${config.appUrl}), storing pools in ${db.kind}`)
})

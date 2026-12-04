import express from 'express'
import type { ApiExchange, ConnectionStatus, WebhookStatus } from '../api-types.js'
import type { Config } from '../config.js'
import { CrystalApiError } from '../crystal/errors.js'
import type { LinkedAccounts } from '../crystal/linkedAccounts.js'
import { WEBHOOK_PATH } from '../crystal/webhookEvents.js'
import { InvalidWebhookSecretError, isWebhookTestResponse, parseWebhookSecrets, type WebhookReceiver } from '../crystal/webhooks.js'
import type { Database } from '../db/Database.js'
import { handle, RequestError } from '../http.js'
import { API_CALLS, ApiCallInputError, buildApiRequest } from './apiCalls.js'
import { findPublicUrl } from './publicUrl.js'
import { normalizeApiUrl, type ExampleSettings } from './settings.js'
import type { WebhookLog } from './webhookLog.js'

/**
 * Example only: the routes behind the example's page that a real integration has nothing like. Entering the Partner
 * API URL, client ID and secrets; the connection status; the API calls tab; the webhook list and test responses.
 */
export function exampleRoutes(deps: {
    config: Config
    db: Database
    settings: ExampleSettings
    redirectUri: string
    linkedAccounts: LinkedAccounts
    webhooks: WebhookReceiver
    webhookLog: WebhookLog
}): express.Router {
    const { config, db, settings, redirectUri, linkedAccounts, webhooks, webhookLog } = deps
    const router = express.Router()

    // Tokens only work with the Partner API and client they were issued by: after either changes on the page, forget a
    // link made with the old ones. A real integration has one of each, so it never needs this.
    router.use((req, _res, next) => {
        const { connection } = req.session
        if (connection && (connection.apiUrl !== settings.apiUrl || connection.clientId !== settings.clientId)) {
            delete req.session.connection
        }
        next()
    })

    router.get('/api/status', (req, res) => {
        const { connection, lastResult } = req.session
        delete req.session.lastResult
        const status: ConnectionStatus = {
            connected: connection !== undefined,
            account: connection?.account,
            scopes: connection?.scopes,
            lastResult,
            apiUrl: settings.apiUrl,
            clientId: settings.clientId,
            clientSecretHint: settings.clientSecretHint,
            redirectUri,
            defaultApiUrl: config.crystalApiUrl,
            settingsSaved: db.kind !== 'memory',
        }
        res.json(status)
    })

    /** Sets the Partner API URL, client ID and secret from the page */
    router.put('/api/crystal/credentials', express.json(), handle(async (req, res) => {
        const body = req.body as { apiUrl?: unknown, clientId?: unknown, clientSecret?: unknown } | undefined
        const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''
        const apiUrl = normalizeApiUrl(text(body?.apiUrl))
        const clientId = text(body?.clientId)
        const clientSecret = text(body?.clientSecret)
        if (apiUrl === undefined) throw new RequestError(400, 'Enter the Partner API URL, starting with https:// (or http:// locally)')
        if (clientId === '' || clientSecret === '') throw new RequestError(400, 'Enter both the client ID and the client secret')
        await settings.setCrystal({ apiUrl, clientId, clientSecret })
        res.status(204).end()
    }))

    /** Forgets the Partner API URL, client ID and secret. Links made with them stop working in this example. */
    router.delete('/api/crystal/credentials', handle(async (_req, res) => {
        await settings.setCrystal(undefined)
        res.status(204).end()
    }))

    /** The API calls tab (apiCalls.ts). Answers with the request and Crystal's response, whatever its status. */
    router.post('/api/crystal/calls/:callId', express.json(), handle(async (req, res) => {
        const call = API_CALLS.find(c => c.id === req.params.callId)
        if (!call) throw new RequestError(404, 'Unknown call')
        const values = (req.body as { values?: Record<string, unknown> } | undefined)?.values ?? {}
        let request: ReturnType<typeof buildApiRequest>
        try {
            request = buildApiRequest(call, values)
        } catch (e) {
            if (e instanceof ApiCallInputError) throw new RequestError(400, e.message)
            throw e
        }

        const exchanges: ApiExchange[] = []
        try {
            await linkedAccounts.withApi(req, api => api.send(call.method, request.path, request.body), exchange => exchanges.push(exchange))
        } catch (e) {
            // Crystal's refusal is in the exchange. An error refreshing the token has no exchange to show.
            if (!(e instanceof CrystalApiError)) throw e
            if (exchanges.length === 0) throw new RequestError(502, e.message)
        }
        // After a refresh and retry, the retry
        res.json(exchanges.at(-1))
    }))

    router.get('/api/webhooks', handle(async (_req, res) => {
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
            deliveries: webhookLog.deliveries,
        }
        res.json(status)
    }))

    /**
     * Sets the webhook signing keys from the page: one whsec_… key, or two separated by a space while you switch keys. An
     * empty value clears them. The keys are never sent back, only their last 4 characters.
     */
    router.put('/api/webhooks/secrets', express.json(), handle(async (req, res) => {
        const value: unknown = (req.body as { secrets?: unknown } | undefined)?.secrets
        if (typeof value !== 'string') throw new RequestError(400, 'secrets must be a string')
        try {
            await settings.setWebhookSecrets(parseWebhookSecrets(value))
        } catch (e) {
            if (e instanceof InvalidWebhookSecretError) throw new RequestError(400, e.message)
            throw e
        }
        res.status(204).end()
    }))

    router.delete('/api/webhooks/deliveries', (_req, res) => {
        webhookLog.clear()
        res.status(204).end()
    })

    /** Choose how the webhook endpoint answers, to see how Crystal retries and pauses */
    router.put('/api/webhooks/test-response', express.json(), (req, res) => {
        const response: unknown = (req.body as { response?: unknown } | undefined)?.response
        if (!isWebhookTestResponse(response)) {
            res.status(400).json({ error: 'response must be ok, error, gone, slow or redirect' })
            return
        }
        webhooks.testResponse = response
        res.status(204).end()
    })

    return router
}

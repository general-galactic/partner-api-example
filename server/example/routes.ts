import express from 'express'
import type { ConnectionStatus, WebhookStatus } from '../api-types.js'
import type { Config } from '../config.js'
import { CrystalApiError } from '../crystal/errors.js'
import type { LinkedAccounts } from '../crystal/linkedAccounts.js'
import { WEBHOOK_PATH } from '../crystal/webhookEvents.js'
import type { WebhookReceiver } from '../crystal/webhooks.js'
import { handle, RequestError } from '../http.js'
import { API_CALLS, ApiCallInputError, buildApiRequest } from './apiCalls.js'
import { findPublicUrl } from './publicUrl.js'
import type { ExchangeRecorder } from './exchanges.js'
import { isWebhookTestResponse } from './webhookInspector.js'
import type { WebhookLog } from './webhookLog.js'

/**
 * Example only: the routes behind the example's page that a real integration has nothing like. The connection status
 * and settings in use; the API calls tab; the webhook list and test responses.
 */
export function exampleRoutes(deps: {
    config: Config
    redirectUri: string
    linkedAccounts: LinkedAccounts
    webhooks: WebhookReceiver
    webhookLog: WebhookLog
    exchanges: ExchangeRecorder
}): express.Router {
    const { config, redirectUri, linkedAccounts, webhooks, webhookLog, exchanges } = deps
    const router = express.Router()

    // Tokens only work with the Partner API and client they were issued by: after either changes in .env, forget a link
    // (in a session saved with sqlite or postgres) made with the old ones
    router.use((req, _res, next) => {
        const { connection } = req.session
        if (connection && (connection.apiUrl !== config.crystal.apiUrl || connection.clientId !== config.crystal.clientId)) {
            delete req.session.connection
        }
        next()
    })

    router.get('/api/status', (req, res) => {
        const { connection, linkingResult: lastResult } = req.session
        delete req.session.linkingResult
        const status: ConnectionStatus = {
            connected: connection !== undefined,
            account: connection?.account,
            scopes: connection?.scopes,
            lastResult,
            apiUrl: config.crystal.apiUrl,
            clientId: config.crystal.clientId,
            clientSecretHint: config.crystal.clientSecret.slice(-4),
            redirectUri,
        }
        res.json(status)
    })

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

        try {
            await linkedAccounts.withApi(req, api => api.send(call.method, request.path, request.body))
        } catch (e) {
            // Crystal's refusal is in the exchange. An error refreshing the token has no exchange to show.
            if (!(e instanceof CrystalApiError)) throw e
            if (exchanges.recorded(req).length === 0) throw new RequestError(502, e.message)
        }
        // After a refresh and retry, the retry
        res.json(exchanges.recorded(req).at(-1))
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
            testResponse: webhookLog.testResponse,
            deliveries: webhookLog.deliveries,
        }
        res.json(status)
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
        webhookLog.testResponse = response
        res.status(204).end()
    })

    return router
}

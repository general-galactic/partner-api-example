import express from 'express'
import type { ReceivedRequest, WebhookDelivery, WebhookTestResponse } from '../api-types.js'
import { WEBHOOK_PATH } from '../crystal/webhookEvents.js'
import type { WebhookHeaders, WebhookReceiver } from '../crystal/webhooks.js'
import type { WebhookLog } from './webhookLog.js'

/**
 * Example only. Runs before the real webhook route (server/crystal/webhookEvents.ts) to:
 * - list every request on the example's page, verified or not, and
 * - answer with the test response picked on the page instead of handling the event, to see how Crystal retries.
 * A real integration has nothing like it.
 */

export const WEBHOOK_TEST_RESPONSES: readonly WebhookTestResponse[] = ['ok', 'error', 'gone', 'slow', 'redirect']

export function isWebhookTestResponse(value: unknown): value is WebhookTestResponse {
    return WEBHOOK_TEST_RESPONSES.includes(value as WebhookTestResponse)
}

/** How long the `slow` test response waits before answering: longer than Crystal waits for an answer */
const SLOW_RESPONSE_MS = 15_000

export function webhookInspector(receiver: WebhookReceiver, log: WebhookLog): express.Router {
    const router = express.Router()
    router.post(WEBHOOK_PATH, express.raw({ type: '*/*', limit: '1mb' }), (req, res, next) => {
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
        // trust proxy (server/index.ts) makes req.protocol and the host the public ones behind a tunnel or load balancer
        const delivery = describeDelivery(receiver, body, req.headers, { method: req.method, url: `${req.protocol}://${req.get('host')}${req.originalUrl}` })

        const testResponse = log.testResponse
        if (!delivery.verified || testResponse === 'ok') {
            // The real route answers, with the same status
            log.add(delivery)
            return next()
        }

        // Answer as if handling failed. The event isn't marked handled, so Crystal's retry is handled.
        delivery.response = testResponse
        delivery.status = testStatus(testResponse)
        log.add(delivery)
        switch (testResponse) {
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
    return router
}

/** What the page shows for one request: the request as received, and what the real route will make of it */
export function describeDelivery(receiver: WebhookReceiver, body: Uint8Array, headers: WebhookHeaders, request: { method: string, url: string }): WebhookDelivery {
    const verification = receiver.verify(body, headers)
    const signature = header(headers, 'webhook-signature')
    const delivery: WebhookDelivery = {
        request: { ...request, headers: flattenHeaders(headers), body: new TextDecoder().decode(body) },
        webhookId: header(headers, 'webhook-id') ?? null,
        receivedAt: new Date().toISOString(),
        type: null,
        verified: verification.verified,
        signatureCount: signature?.split(' ').filter(s => s.startsWith('v1,')).length ?? 0,
        duplicate: false,
        status: verification.verified ? 200 : verification.status,
        response: verification.verified ? 'ok' : 'rejected',
    }
    if (verification.verified) {
        delivery.type = verification.event.type
        delivery.payload = verification.event
        delivery.verifiedWithKey = verification.verifiedWithKey
        delivery.duplicate = receiver.hasHandled(verification.webhookId)
    } else {
        delivery.error = verification.status === 503 ? 'No webhook secret is set. Set CRYSTAL_WEBHOOK_SECRET in .env and restart.' : verification.error
    }
    return delivery
}

/** The status each test response answers with. `slow` answers 200, but only after Crystal has stopped waiting. */
function testStatus(response: WebhookTestResponse): number {
    switch (response) {
        case 'ok':
        case 'slow': return 200
        case 'error': return 500
        case 'gone': return 410
        case 'redirect': return 302
    }
}

function flattenHeaders(headers: WebhookHeaders): ReceivedRequest['headers'] {
    const flat: ReceivedRequest['headers'] = {}
    for (const [name, value] of Object.entries(headers)) {
        if (value !== undefined) flat[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value
    }
    return flat
}

function header(headers: WebhookHeaders, name: string): string | undefined {
    const value = headers[name]
    return Array.isArray(value) ? value[0] : value
}

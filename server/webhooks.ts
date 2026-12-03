import { Webhook, WebhookVerificationError } from 'standardwebhooks'
import type { ReceivedRequest, WebhookDelivery, WebhookTestResponse } from './api-types.js'

/**
 * Receives Crystal's webhooks. Crystal follows the Standard Webhooks spec (https://www.standardwebhooks.com), so any
 * Standard Webhooks library can verify them. This example uses the `standardwebhooks` npm package.
 *
 * What every receiver should do:
 * 1. Verify the signature against the raw request body, byte for byte, before parsing it. Re-serialized JSON won't
 *    match.
 * 2. Let the library check webhook-timestamp too: it rejects requests more than 5 minutes old, so a captured request
 *    can't be replayed later.
 * 3. Skip duplicates by webhook-id. Crystal retries until you answer 2xx, so you can get one event more than once.
 * 4. Answer 2xx quickly and do slow work afterwards. Crystal gives up on a request after a few seconds and retries it.
 */

export const WEBHOOK_TEST_RESPONSES: readonly WebhookTestResponse[] = ['ok', 'error', 'gone', 'slow', 'redirect']

export function isWebhookTestResponse(value: unknown): value is WebhookTestResponse {
    return WEBHOOK_TEST_RESPONSES.includes(value as WebhookTestResponse)
}

/** A key that the standardwebhooks library can't use */
export class InvalidWebhookSecretError extends Error {}

/** A verified event. Ignore types you don't know: Crystal may add new ones. */
export type CrystalWebhookEvent = { type: string, [field: string]: unknown }

type Headers = Record<string, string | string[] | undefined>

/** How long to remember a handled webhook-id. Crystal's retries for one event are over well within a day. */
const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000
const KEPT_DELIVERIES = 50
/** whsec_ and the base64 key */
const WEBHOOK_SECRET_PATTERN = /^whsec_[A-Za-z0-9+/]{16,}={0,2}$/

export class WebhookReceiver {

    /** One per key, in the order given. Two while you switch to a new key, so either verifies. */
    private verifiers: Webhook[] = []
    /** The last 4 characters of each key, in order, to tell them apart without showing them */
    private hints: string[] = []
    /** webhook-id to when it was handled. A real integration keeps this in its database. */
    private readonly handled = new Map<string, number>()
    /** Newest first, for the example's page */
    readonly deliveries: WebhookDelivery[] = []
    /** Testing only: how to answer verified webhooks. A real integration always handles them and answers 2xx. */
    testResponse: WebhookTestResponse = 'ok'

    /**
     * `secrets`: your webhook signing keys, whsec_… Throws if one isn't a valid key.
     * `onEvent`: called once per verified, new event.
     */
    constructor(secrets: string[], private readonly onEvent: (event: CrystalWebhookEvent) => void, private readonly now: () => number = Date.now) {
        this.setSecrets(secrets)
    }

    /**
     * Replaces the signing keys. Throws, keeping the old keys, if one isn't a valid key. An empty list rejects every
     * webhook until keys are set again. A real integration loads its key from its secret store; this example takes it
     * from its page so a hosted copy can be pointed at any app.
     */
    setSecrets(secrets: string[]): void {
        const verifiers = secrets.map(secret => {
            const invalid = new InvalidWebhookSecretError(`${secret.slice(0, 8)}… isn't a webhook signing key. Copy the whole whsec_… key from Crystal.`)
            // The library decodes anything base64-like, so check the shape first: a typo would reject every webhook
            if (!WEBHOOK_SECRET_PATTERN.test(secret)) throw invalid
            try {
                return new Webhook(secret)
            } catch {
                throw invalid
            }
        })
        this.verifiers = verifiers
        this.hints = secrets.map(secret => secret.slice(-4))
    }

    /** The last 4 characters of each key, in order, to tell them apart without showing them */
    get keyHints(): string[] {
        return [...this.hints]
    }

    get keyCount(): number {
        return this.verifiers.length
    }

    /**
     * Verifies and handles one request. Returns what to answer with (the delivery's `status`). `request` is the method
     * and URL, kept with the headers and body only so the example's page can show the whole request.
     */
    receive(body: Uint8Array, headers: Headers, request: { method: string, url: string } = { method: 'POST', url: '' }): WebhookDelivery {
        const id = header(headers, 'webhook-id')
        const timestamp = header(headers, 'webhook-timestamp')
        const signature = header(headers, 'webhook-signature')
        const delivery: WebhookDelivery = {
            request: { ...request, headers: flattenHeaders(headers), body: new TextDecoder().decode(body) },
            webhookId: id ?? null,
            receivedAt: new Date(this.now()).toISOString(),
            type: null,
            verified: false,
            signatureCount: signature?.split(' ').filter(s => s.startsWith('v1,')).length ?? 0,
            duplicate: false,
            status: 401,
            response: 'rejected',
        }
        this.keep(delivery)

        if (this.verifiers.length === 0) {
            delivery.error = 'No webhook secret is set. Enter it on the Webhooks tab.'
            delivery.status = 503
            return delivery
        }
        if (id === undefined || timestamp === undefined || signature === undefined) {
            delivery.error = 'Missing webhook-id, webhook-timestamp or webhook-signature'
            delivery.status = 400
            return delivery
        }

        let event: CrystalWebhookEvent | undefined
        for (const [index, verifier] of this.verifiers.entries()) {
            try {
                const payload = verifier.verify(body, { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signature })
                if (!isEvent(payload)) {
                    delivery.error = 'The body isn\'t a JSON object with a type'
                    delivery.status = 400
                    return delivery
                }
                event = payload
                delivery.verifiedWithKey = index + 1
                break
            } catch (e) {
                if (!(e instanceof WebhookVerificationError) && !(e instanceof SyntaxError)) throw e
                delivery.error = e instanceof SyntaxError ? 'The body isn\'t JSON' : e.message
            }
        }
        if (event === undefined) return delivery

        delivery.verified = true
        delete delivery.error
        delivery.type = event.type
        delivery.payload = event
        delivery.response = this.testResponse

        if (this.testResponse !== 'ok') {
            // Testing: answer as if handling failed. The event isn't marked handled, so Crystal's retry is handled.
            delivery.status = testStatus(this.testResponse)
            return delivery
        }

        this.forgetOldIds()
        delivery.status = 200
        if (this.handled.has(id)) {
            delivery.duplicate = true
            return delivery
        }
        this.handled.set(id, this.now())
        this.onEvent(event)
        return delivery
    }

    /**
     * Empties the list the page shows. Handled webhook-ids are kept, so a retry of an event handled before is still
     * answered as a duplicate.
     */
    clearDeliveries(): void {
        this.deliveries.length = 0
    }

    private keep(delivery: WebhookDelivery): void {
        this.deliveries.unshift(delivery)
        this.deliveries.length = Math.min(this.deliveries.length, KEPT_DELIVERIES)
    }

    private forgetOldIds(): void {
        const cutoff = this.now() - DUPLICATE_WINDOW_MS
        for (const [id, handledAt] of this.handled) {
            if (handledAt < cutoff) this.handled.delete(id)
        }
    }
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

/** Keys as typed on the page: one, or several separated by spaces or commas while you switch keys. */
export function parseWebhookSecrets(value: string | undefined): string[] {
    return (value ?? '').split(/[\s,]+/).filter(secret => secret !== '')
}

function flattenHeaders(headers: Headers): ReceivedRequest['headers'] {
    const flat: ReceivedRequest['headers'] = {}
    for (const [name, value] of Object.entries(headers)) {
        if (value !== undefined) flat[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value
    }
    return flat
}

function header(headers: Headers, name: string): string | undefined {
    const value = headers[name]
    return Array.isArray(value) ? value[0] : value
}

function isEvent(value: unknown): value is CrystalWebhookEvent {
    return typeof value === 'object' && value !== null && !Array.isArray(value) && typeof (value as { type?: unknown }).type === 'string'
}

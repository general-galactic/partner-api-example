import { Webhook, WebhookVerificationError } from 'standardwebhooks'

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
 *
 * The route is in server/crystal/webhookEvents.ts, with what to do for each event type.
 */

/** A key that the standardwebhooks library can't use */
export class InvalidWebhookSecretError extends Error {}

/** A verified event. Ignore types you don't know: Crystal may add new ones. */
export type CrystalWebhookEvent = { type: string, [field: string]: unknown }

export type WebhookHeaders = Record<string, string | string[] | undefined>

/** verify()'s answer: the event, or why the request was rejected and the status to answer with */
export type WebhookVerification =
    | { verified: true, webhookId: string, event: CrystalWebhookEvent, /** Which of your keys verified it: 1 is the first */ verifiedWithKey: number }
    | { verified: false, /** 400: malformed. 401: bad signature or too old. 503: no key set. */ status: 400 | 401 | 503, error: string }

/** receive()'s answer: the status to answer Crystal with, and the event to handle (none for a rejection or a duplicate) */
export type WebhookReceipt = { status: number, event?: CrystalWebhookEvent, error?: string }

/** How long to remember a handled webhook-id. Crystal's retries for one event are over well within a day. */
const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000
/** whsec_ and the base64 key */
const WEBHOOK_SECRET_PATTERN = /^whsec_[A-Za-z0-9+/]{16,}={0,2}$/

export class WebhookReceiver {

    /** One per key, in the order given. Two while you switch to a new key, so either verifies. */
    private verifiers: Webhook[] = []
    /** The last 4 characters of each key, in order, to tell them apart without showing them */
    private hints: string[] = []
    /** webhook-id to when it was handled. A real integration keeps this in its database. */
    private readonly handled = new Map<string, number>()

    /** `secrets`: your webhook signing keys, whsec_…, from your secret store. Throws if one isn't a valid key. */
    constructor(secrets: string[], private readonly now: () => number = Date.now) {
        this.setSecrets(secrets)
    }

    /**
     * Replaces the signing keys, e.g. to add the new key while Crystal rotates yours. Throws, keeping the old keys, if
     * one isn't a valid key. An empty list rejects every webhook until keys are set again.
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
     * Verifies one request and skips duplicates: returns the status to answer with, and the event when it's verified
     * and new. Each event is returned once, so handle it once.
     */
    receive(body: Uint8Array, headers: WebhookHeaders): WebhookReceipt {
        const verification = this.verify(body, headers)
        if (!verification.verified) return { status: verification.status, error: verification.error }

        this.forgetOldIds()
        // A retry of an event already handled: answer 2xx so Crystal stops retrying, but don't handle it again
        if (this.handled.has(verification.webhookId)) return { status: 200 }
        this.handled.set(verification.webhookId, this.now())
        return { status: 200, event: verification.event }
    }

    /** Checks the signature and timestamp only. It doesn't skip duplicates or mark the event handled: receive() does. */
    verify(body: Uint8Array, headers: WebhookHeaders): WebhookVerification {
        if (this.verifiers.length === 0) return { verified: false, status: 503, error: 'No webhook signing key is set' }

        const id = header(headers, 'webhook-id')
        const timestamp = header(headers, 'webhook-timestamp')
        const signature = header(headers, 'webhook-signature')
        if (id === undefined || timestamp === undefined || signature === undefined) {
            return { verified: false, status: 400, error: 'Missing webhook-id, webhook-timestamp or webhook-signature' }
        }

        let error = ''
        for (const [index, verifier] of this.verifiers.entries()) {
            try {
                const payload = verifier.verify(body, { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signature })
                if (!isEvent(payload)) return { verified: false, status: 400, error: 'The body isn\'t a JSON object with a type' }
                return { verified: true, webhookId: id, event: payload, verifiedWithKey: index + 1 }
            } catch (e) {
                if (!(e instanceof WebhookVerificationError) && !(e instanceof SyntaxError)) throw e
                error = e instanceof SyntaxError ? 'The body isn\'t JSON' : e.message
            }
        }
        return { verified: false, status: 401, error }
    }

    /** Whether receive() already returned this event (within the last day) */
    hasHandled(webhookId: string): boolean {
        this.forgetOldIds()
        return this.handled.has(webhookId)
    }

    private forgetOldIds(): void {
        const cutoff = this.now() - DUPLICATE_WINDOW_MS
        for (const [id, handledAt] of this.handled) {
            if (handledAt < cutoff) this.handled.delete(id)
        }
    }
}

function header(headers: WebhookHeaders, name: string): string | undefined {
    const value = headers[name]
    return Array.isArray(value) ? value[0] : value
}

function isEvent(value: unknown): value is CrystalWebhookEvent {
    return typeof value === 'object' && value !== null && !Array.isArray(value) && typeof (value as { type?: unknown }).type === 'string'
}

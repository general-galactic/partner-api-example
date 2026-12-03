import { createHmac, randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InvalidWebhookSecretError, parseWebhookSecrets, WebhookReceiver, type CrystalWebhookEvent } from '../server/webhooks.js'

const NOW = Date.parse('2026-12-01T12:00:00Z')
const newKey = () => `whsec_${randomBytes(32).toString('base64')}`

/** Signs like the Standard Webhooks spec, without the library: base64 HMAC-SHA256 of "{id}.{timestamp}.{body}" */
function sign(key: string, id: string, timestamp: number, body: string): string {
    const bytes = Buffer.from(key.slice('whsec_'.length), 'base64')
    return `v1,${createHmac('sha256', bytes).update(`${id}.${timestamp}.${body}`).digest('base64')}`
}

function request(keys: string[], options: { id?: string, timestamp?: number, body?: string } = {}) {
    const id = options.id ?? 'msg_1'
    const timestamp = options.timestamp ?? NOW / 1000
    const body = options.body ?? JSON.stringify({ type: 'vessel.status_changed', data: { externalId: 'pool-42' } })
    return {
        body: Buffer.from(body),
        headers: {
            'webhook-id': id,
            'webhook-timestamp': String(timestamp),
            'webhook-signature': keys.map(key => sign(key, id, timestamp, body)).join(' '),
        },
    }
}

function receiver(secrets: string[]) {
    const events: CrystalWebhookEvent[] = []
    return { events, receiver: new WebhookReceiver(secrets, event => events.push(event), () => NOW) }
}

describe('WebhookReceiver', () => {
    // The library checks webhook-timestamp against the clock
    beforeEach(() => {
        vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    })
    afterEach(() => {
        vi.useRealTimers()
    })

    it('verifies a signed event and hands it over once', () => {
        const key = newKey()
        const { receiver: webhooks, events } = receiver([key])
        const { body, headers } = request([key])

        const delivery = webhooks.receive(body, headers)

        expect(delivery).toMatchObject({ verified: true, status: 200, type: 'vessel.status_changed', signatureCount: 1, verifiedWithKey: 1, duplicate: false })
        expect(events).toEqual([{ type: 'vessel.status_changed', data: { externalId: 'pool-42' } }])
    })

    it('answers a retry with 200 but doesn\'t handle it again', () => {
        const key = newKey()
        const { receiver: webhooks, events } = receiver([key])

        webhooks.receive(request([key]).body, request([key]).headers)
        const retry = webhooks.receive(request([key]).body, request([key]).headers)

        expect(retry).toMatchObject({ status: 200, duplicate: true })
        expect(events).toHaveLength(1)
    })

    it('verifies while Crystal signs with an old and a new key', () => {
        const oldKey = newKey()
        const nextKey = newKey()
        const { receiver: webhooks } = receiver([nextKey])

        const delivery = webhooks.receive(request([nextKey, oldKey]).body, request([nextKey, oldKey]).headers)

        expect(delivery).toMatchObject({ verified: true, signatureCount: 2 })
    })

    it('verifies with any of your keys while you switch', () => {
        const oldKey = newKey()
        const nextKey = newKey()
        const { receiver: webhooks } = receiver([oldKey, nextKey])

        const delivery = webhooks.receive(request([nextKey]).body, request([nextKey]).headers)

        expect(delivery).toMatchObject({ verified: true, verifiedWithKey: 2 })
    })

    it('rejects a wrong key, a changed body, and an old timestamp', () => {
        const key = newKey()
        const { receiver: webhooks, events } = receiver([key])

        const wrongKey = request([newKey()])
        const changed = request([key])
        const old = request([key], { timestamp: NOW / 1000 - 10 * 60 })

        expect(webhooks.receive(wrongKey.body, wrongKey.headers)).toMatchObject({ verified: false, status: 401 })
        expect(webhooks.receive(Buffer.from('{"type":"partner.revoked"}'), changed.headers)).toMatchObject({ verified: false, status: 401 })
        expect(webhooks.receive(old.body, old.headers)).toMatchObject({ verified: false, status: 401, error: 'Message timestamp too old' })
        expect(events).toEqual([])
    })

    it('rejects a request without the headers, and answers 503 without a key', () => {
        const key = newKey()
        const { body } = request([key])

        expect(receiver([key]).receiver.receive(body, {})).toMatchObject({ verified: false, status: 400 })
        expect(receiver([]).receiver.receive(body, request([key]).headers)).toMatchObject({ verified: false, status: 503 })
    })

    it('answers with the test response without handling the event, so the retry is handled', () => {
        const key = newKey()
        const { receiver: webhooks, events } = receiver([key])

        webhooks.testResponse = 'gone'
        expect(webhooks.receive(request([key]).body, request([key]).headers)).toMatchObject({ verified: true, status: 410, response: 'gone' })
        webhooks.testResponse = 'error'
        expect(webhooks.receive(request([key]).body, request([key]).headers)).toMatchObject({ status: 500 })
        expect(events).toEqual([])

        webhooks.testResponse = 'ok'
        expect(webhooks.receive(request([key]).body, request([key]).headers)).toMatchObject({ status: 200, duplicate: false })
        expect(events).toHaveLength(1)
    })

    it('keeps the request as received: method, URL, every header and the raw body', () => {
        const key = newKey()
        const { receiver: webhooks } = receiver([key])
        const { body, headers } = request([key])

        const delivery = webhooks.receive(body, { ...headers, 'Content-Type': 'application/json', 'x-forwarded-for': ['1.2.3.4', '5.6.7.8'] }, { method: 'POST', url: 'https://partner.example/api/webhooks/crystal' })

        expect(delivery.request).toEqual({
            method: 'POST',
            url: 'https://partner.example/api/webhooks/crystal',
            headers: { ...headers, 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4, 5.6.7.8' },
            body: body.toString(),
        })
    })

    it('keeps the newest deliveries first', () => {
        const key = newKey()
        const { receiver: webhooks } = receiver([key])

        webhooks.receive(request([key], { id: 'msg_a' }).body, request([key], { id: 'msg_a' }).headers)
        webhooks.receive(request([key], { id: 'msg_b' }).body, request([key], { id: 'msg_b' }).headers)

        expect(webhooks.deliveries.map(d => d.webhookId)).toEqual(['msg_b', 'msg_a'])
    })
})

describe('WebhookReceiver.clearDeliveries', () => {
    beforeEach(() => {
        vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    })
    afterEach(() => {
        vi.useRealTimers()
    })

    it('empties the list but still skips duplicates', () => {
        const key = newKey()
        const { receiver: webhooks, events } = receiver([key])
        const { body, headers } = request([key])

        webhooks.receive(body, headers)
        webhooks.clearDeliveries()
        expect(webhooks.deliveries).toEqual([])

        expect(webhooks.receive(body, headers)).toMatchObject({ verified: true, duplicate: true })
        expect(webhooks.deliveries).toHaveLength(1)
        expect(events).toHaveLength(1)
    })
})

describe('WebhookReceiver key hints', () => {
    it('shows only the last 4 characters of each key', () => {
        const webhooks = new WebhookReceiver(['whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw', 'whsec_C2FVsBQIhrscChlQIMV+b5sSYspob7oD'], () => {})
        expect(webhooks.keyHints).toEqual(['LaSw', 'b7oD'])
    })
})

describe('WebhookReceiver.setSecrets', () => {
    it('replaces the keys, and keeps the old ones when a new one is invalid', () => {
        const webhooks = new WebhookReceiver([], () => {})
        expect(webhooks.keyCount).toBe(0)
        webhooks.setSecrets(['whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'])
        expect(webhooks.keyHints).toEqual(['LaSw'])
        expect(() => webhooks.setSecrets(['not a key!'])).toThrow(InvalidWebhookSecretError)
        expect(() => webhooks.setSecrets(['bogus'])).toThrow(InvalidWebhookSecretError)
        expect(() => webhooks.setSecrets(['whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw', 'whsec_'])).toThrow(InvalidWebhookSecretError)
        expect(webhooks.keyHints).toEqual(['LaSw'])
        webhooks.setSecrets([])
        expect(webhooks.keyCount).toBe(0)
    })
})

describe('parseWebhookSecrets', () => {
    it('reads one key or several separated by spaces or commas', () => {
        expect(parseWebhookSecrets(undefined)).toEqual([])
        expect(parseWebhookSecrets('')).toEqual([])
        expect(parseWebhookSecrets('whsec_a')).toEqual(['whsec_a'])
        expect(parseWebhookSecrets(' whsec_a, whsec_b  whsec_c ')).toEqual(['whsec_a', 'whsec_b', 'whsec_c'])
    })
})

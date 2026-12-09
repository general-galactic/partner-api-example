import { createHmac, randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import type { AddressInfo } from 'node:net'
import { InvalidWebhookSecretError, WebhookReceiver } from '../server/crystal/webhooks.js'
import { describeDelivery, webhookInspector } from '../server/example/webhookInspector.js'
import { WebhookLog } from '../server/example/webhookLog.js'
import { WEBHOOK_PATH } from '../server/crystal/webhookEvents.js'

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
    return new WebhookReceiver(secrets, () => NOW)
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
        const { body, headers } = request([key])

        expect(receiver([key]).receive(body, headers)).toEqual({ status: 200, event: { type: 'vessel.status_changed', data: { externalId: 'pool-42' } } })
    })

    it('answers a retry with 200 but doesn\'t hand it over again', () => {
        const key = newKey()
        const webhooks = receiver([key])

        expect(webhooks.receive(request([key]).body, request([key]).headers).event).toBeDefined()
        expect(webhooks.receive(request([key]).body, request([key]).headers)).toEqual({ status: 200 })
        expect(webhooks.hasHandled('msg_1')).toBe(true)
    })

    it('verify() doesn\'t mark the event handled', () => {
        const key = newKey()
        const webhooks = receiver([key])

        expect(webhooks.verify(request([key]).body, request([key]).headers)).toMatchObject({ verified: true, webhookId: 'msg_1' })
        expect(webhooks.hasHandled('msg_1')).toBe(false)
        expect(webhooks.receive(request([key]).body, request([key]).headers).event).toBeDefined()
    })

    it('verifies while Crystal signs with an old and a new key', () => {
        const oldKey = newKey()
        const nextKey = newKey()

        expect(receiver([nextKey]).verify(request([nextKey, oldKey]).body, request([nextKey, oldKey]).headers)).toMatchObject({ verified: true, verifiedWithKey: 1 })
    })

    it('verifies with any of your keys while you switch', () => {
        const oldKey = newKey()
        const nextKey = newKey()

        expect(receiver([oldKey, nextKey]).verify(request([nextKey]).body, request([nextKey]).headers)).toMatchObject({ verified: true, verifiedWithKey: 2 })
    })

    it('rejects a wrong key, a changed body, and an old timestamp', () => {
        const key = newKey()
        const webhooks = receiver([key])

        const wrongKey = request([newKey()])
        const changed = request([key])
        const old = request([key], { timestamp: NOW / 1000 - 10 * 60 })

        expect(webhooks.receive(wrongKey.body, wrongKey.headers)).toEqual({ status: 401, error: expect.any(String) as string })
        expect(webhooks.receive(Buffer.from('{"type":"partner.revoked"}'), changed.headers)).toEqual({ status: 401, error: expect.any(String) as string })
        expect(webhooks.receive(old.body, old.headers)).toEqual({ status: 401, error: 'Message timestamp too old' })
    })

    it('rejects a request without the headers, and answers 503 without a key', () => {
        const key = newKey()
        const { body } = request([key])

        expect(receiver([key]).receive(body, {})).toMatchObject({ status: 400 })
        expect(receiver([]).receive(body, request([key]).headers)).toMatchObject({ status: 503 })
    })
})

describe('describeDelivery', () => {
    beforeEach(() => {
        vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    })
    afterEach(() => {
        vi.useRealTimers()
    })

    it('keeps the request as received: method, URL, every header and the raw body', () => {
        const key = newKey()
        const { body, headers } = request([key])

        const delivery = describeDelivery(receiver([key]), body, { ...headers, 'x-forwarded-for': ['1.2.3.4', '5.6.7.8'] }, { method: 'POST', url: 'https://partner.example/api/webhooks/crystal' })

        expect(delivery.request).toEqual({
            method: 'POST',
            url: 'https://partner.example/api/webhooks/crystal',
            headers: { ...headers, 'x-forwarded-for': '1.2.3.4, 5.6.7.8' },
            body: body.toString(),
        })
    })

    it('says which key verified it, how many signatures came, and whether it\'s a duplicate', () => {
        const oldKey = newKey()
        const nextKey = newKey()
        const webhooks = receiver([oldKey, nextKey])
        const { body, headers } = request([nextKey, oldKey])
        const describe = () => describeDelivery(webhooks, body, headers, { method: 'POST', url: '' })

        expect(describe()).toMatchObject({ verified: true, status: 200, type: 'vessel.status_changed', signatureCount: 2, verifiedWithKey: 1, duplicate: false })
        webhooks.receive(body, headers)
        expect(describe()).toMatchObject({ duplicate: true })
    })

    it('describes a rejected request', () => {
        const { body, headers } = request([newKey()])
        expect(describeDelivery(receiver([newKey()]), body, headers, { method: 'POST', url: '' })).toMatchObject({ verified: false, status: 401, response: 'rejected' })
    })
})

describe('webhookInspector', () => {
    beforeEach(() => {
        vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    })
    afterEach(() => {
        vi.useRealTimers()
    })

    /** The inspector in front of a stand-in for the real route, which records what it handled */
    async function serve(key: string) {
        const webhooks = receiver([key])
        const log = new WebhookLog()
        const handled: unknown[] = []
        const app = express()
        app.use(webhookInspector(webhooks, log))
        app.post(WEBHOOK_PATH, express.raw({ type: '*/*' }), (req, res) => {
            const { status, event } = webhooks.receive(req.body as Buffer, req.headers)
            if (event) handled.push(event)
            res.status(status).end()
        })
        const server = app.listen(0)
        await new Promise(resolve => server.once('listening', resolve))
        const post = async () => {
            const { body, headers } = request([key])
            const response = await fetch(`http://localhost:${(server.address() as AddressInfo).port}${WEBHOOK_PATH}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body, redirect: 'manual' })
            return response.status
        }
        return { log, handled, post, close: () => server.close() }
    }

    it('answers with the test response without handling the event, so the retry is handled', async () => {
        const { log, handled, post, close } = await serve(newKey())
        try {
            log.testResponse = 'gone'
            expect(await post()).toBe(410)
            log.testResponse = 'error'
            expect(await post()).toBe(500)
            expect(handled).toEqual([])

            log.testResponse = 'ok'
            expect(await post()).toBe(200)
            expect(handled).toHaveLength(1)
            expect(log.deliveries.map(d => [d.status, d.response])).toEqual([[200, 'ok'], [500, 'error'], [410, 'gone']])
        } finally {
            close()
        }
    })
})

describe('WebhookLog', () => {
    beforeEach(() => {
        vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    })
    afterEach(() => {
        vi.useRealTimers()
    })

    it('keeps the newest deliveries first, and clearing it doesn\'t make a retry new', () => {
        const key = newKey()
        const webhooks = receiver([key])
        const log = new WebhookLog()
        const deliver = (id: string) => {
            const { body, headers } = request([key], { id })
            log.add(describeDelivery(webhooks, body, headers, { method: 'POST', url: '' }))
            webhooks.receive(body, headers)
        }

        deliver('msg_a')
        deliver('msg_b')
        expect(log.deliveries.map(d => d.webhookId)).toEqual(['msg_b', 'msg_a'])

        log.clear()
        expect(log.deliveries).toEqual([])
        const { body, headers } = request([key], { id: 'msg_a' })
        expect(webhooks.receive(body, headers)).toEqual({ status: 200 })
    })
})

describe('WebhookReceiver key hints', () => {
    it('shows only the last 4 characters of each key', () => {
        const webhooks = new WebhookReceiver(['whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw', 'whsec_C2FVsBQIhrscChlQIMV+b5sSYspob7oD'])
        expect(webhooks.keyHints).toEqual(['LaSw', 'b7oD'])
    })
})

describe('WebhookReceiver.setSecrets', () => {
    it('replaces the keys, and keeps the old ones when a new one is invalid', () => {
        const webhooks = new WebhookReceiver([])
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


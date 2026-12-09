import express from 'express'
import type { Database } from '../db/Database.js'
import type { CrystalWebhookEvent, WebhookReceiver } from './webhooks.js'

/** Where Crystal POSTs webhooks. Give Crystal your public HTTPS origin followed by this path. */
export const WEBHOOK_PATH = '/api/webhooks/crystal'

/**
 * Handles a verified, new webhook event. Called once per event, after duplicates are skipped, and after Crystal has
 * been answered. Keep it fast anyway: a real integration saves the event or queues a job here, and does the slow work
 * (like calling the API for the latest readings) afterwards.
 */
export async function handleWebhookEvent(db: Database, event: CrystalWebhookEvent): Promise<void> {
    const data = (typeof event.data === 'object' && event.data !== null ? event.data : {}) as { linkId?: unknown, externalId?: unknown }
    switch (event.type) {
        case 'vessel.status_changed':
            // A pool you mapped (PUT /v1/vessels/:publicVesselId/externalId) has a new water status. data.externalId
            // is your pool's ID: call GET /v1/vessels/linked/:externalId for its readings.
            console.log('Webhook: a pool\'s status changed', event)
            break
        case 'vessel.unlinked':
            // The pool is no longer shared with you (you, the account owner or Crystal unlinked it): forget the link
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

/**
 * The route Crystal POSTs to. Crystal calls from the internet, so it needs a public HTTPS URL (see the README).
 * express.raw keeps the exact bytes: the signature covers the body as sent, not as re-serialized.
 */
export function webhookRoutes(receiver: WebhookReceiver, db: Database): express.Router {
    const router = express.Router()
    router.post(WEBHOOK_PATH, express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
        const { status, event, error } = receiver.receive(body, req.headers)
        if (error) console.warn(`Webhook rejected (${status}): ${error}`)

        // Answer first: Crystal only waits a few seconds
        res.status(status).end()
        // Crystal has its 2xx already, so errors from here on are this app's to deal with, not Crystal's to retry
        if (event) handleWebhookEvent(db, event).catch((e: unknown) => console.error('Handling a webhook failed:', e))
    })
    return router
}

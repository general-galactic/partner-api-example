import type { WebhookDelivery, WebhookTestResponse } from '../api-types.js'

const KEPT_DELIVERIES = 50

/** Example only: the webhook requests the example's page lists, newest first. A real integration logs them instead. */
export class WebhookLog {
    readonly deliveries: WebhookDelivery[] = []
    /** How to answer verified webhooks (webhookInspector.ts). A real integration always handles them and answers 2xx. */
    testResponse: WebhookTestResponse = 'ok'

    add(delivery: WebhookDelivery): void {
        this.deliveries.unshift(delivery)
        this.deliveries.length = Math.min(this.deliveries.length, KEPT_DELIVERIES)
    }

    /** Empties the list. The receiver still remembers handled webhook-ids, so a retry is still a duplicate. */
    clear(): void {
        this.deliveries.length = 0
    }
}

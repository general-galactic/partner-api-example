import type { CrystalAppSettings } from '../crystal/oauth.js'
import type { WebhookReceiver } from '../crystal/webhooks.js'
import type { Database } from '../db/Database.js'

/**
 * Example only. The Partner API URL, client ID and secret, and the webhook signing keys, as entered on the example's
 * page, so a hosted copy can be pointed at any Partner API and app. Saved in the example's database so they survive a
 * restart (with sqlite or postgres; the memory database forgets them).
 *
 * A real integration has none of this: it loads its Partner API URL from its config and its secrets from a secret
 * manager at startup, and never takes them from a web page.
 */

/** Thrown when a call needs the Partner API URL, client ID and secret and none have been entered yet */
export class MissingCredentialsError extends Error {
    constructor() {
        super('Enter the Partner API URL and your client ID and secret first')
    }
}

/**
 * A Partner API base URL as typed: http(s) only, trimmed, without a trailing slash, query or fragment. Undefined if
 * it isn't one.
 */
export function normalizeApiUrl(value: string): string | undefined {
    let url: URL
    try {
        url = new URL(value.trim())
    } catch {
        return undefined
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '')
}

const CRYSTAL_KEY = 'crystal'
const WEBHOOK_SECRETS_KEY = 'webhookSecrets'

export class ExampleSettings {
    private crystal?: CrystalAppSettings

    constructor(private readonly db: Database, private readonly webhooks: WebhookReceiver) {}

    get apiUrl(): string | undefined {
        return this.crystal?.apiUrl
    }

    get clientId(): string | undefined {
        return this.crystal?.clientId
    }

    /** The last 4 characters of the secret, to tell secrets apart without showing them */
    get clientSecretHint(): string | undefined {
        return this.crystal?.clientSecret.slice(-4)
    }

    /** For CrystalOAuth. Throws MissingCredentialsError until they've been entered. */
    crystalSettings(): CrystalAppSettings {
        if (!this.crystal) throw new MissingCredentialsError()
        return this.crystal
    }

    /** Replaces the Partner API URL, client ID and secret, or forgets them (undefined), and saves them */
    async setCrystal(settings: CrystalAppSettings | undefined): Promise<void> {
        this.crystal = settings && { ...settings }
        await this.db.setSetting(CRYSTAL_KEY, settings ? JSON.stringify(settings) : null)
    }

    /** Replaces the webhook signing keys and saves them. Throws InvalidWebhookSecretError, changing nothing, for a bad key. */
    async setWebhookSecrets(secrets: string[]): Promise<void> {
        this.webhooks.setSecrets(secrets)
        await this.db.setSetting(WEBHOOK_SECRETS_KEY, secrets.length > 0 ? JSON.stringify(secrets) : null)
    }

    /** Applies the saved settings at startup. A saved value that no longer makes sense is skipped with a warning. */
    async load(): Promise<void> {
        const savedCrystal = await this.db.getSetting(CRYSTAL_KEY)
        if (savedCrystal !== undefined) {
            const settings = parse<CrystalAppSettings>(savedCrystal)
            if (settings && typeof settings.apiUrl === 'string' && typeof settings.clientId === 'string' && typeof settings.clientSecret === 'string') {
                this.crystal = settings
            } else {
                console.warn('Ignoring the saved Partner API settings: enter them again on the page')
            }
        }

        const savedSecrets = await this.db.getSetting(WEBHOOK_SECRETS_KEY)
        if (savedSecrets !== undefined) {
            const secrets = parse<string[]>(savedSecrets)
            try {
                if (!Array.isArray(secrets) || !secrets.every(secret => typeof secret === 'string')) throw new Error('not a list of keys')
                this.webhooks.setSecrets(secrets)
            } catch (e) {
                console.warn(`Ignoring the saved webhook secret (${e instanceof Error ? e.message : String(e)}): enter it again on the page`)
            }
        }
    }
}

function parse<T>(json: string): T | undefined {
    try {
        return JSON.parse(json) as T
    } catch {
        return undefined
    }
}

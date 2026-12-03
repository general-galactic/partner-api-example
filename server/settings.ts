import type { CrystalAppSettings, CrystalClient } from './crystal.js'
import type { Database } from './db/Database.js'
import type { WebhookReceiver } from './webhooks.js'

/**
 * The settings entered on the example's page, saved in its database so they survive a restart (with sqlite or
 * postgres; the memory database forgets them). Only this example does this: a real integration loads its Partner API
 * URL from its config and its secrets from a secret manager, and never takes them from a web page.
 */

const CRYSTAL_KEY = 'crystal'
const WEBHOOK_SECRETS_KEY = 'webhookSecrets'

export async function saveCrystalSettings(db: Database, settings: CrystalAppSettings | undefined): Promise<void> {
    await db.setSetting(CRYSTAL_KEY, settings ? JSON.stringify(settings) : null)
}

export async function saveWebhookSecrets(db: Database, secrets: string[]): Promise<void> {
    await db.setSetting(WEBHOOK_SECRETS_KEY, secrets.length > 0 ? JSON.stringify(secrets) : null)
}

/** Applies the saved settings at startup. A saved value that no longer makes sense is skipped with a warning. */
export async function loadSavedSettings(db: Database, crystal: CrystalClient, webhooks: WebhookReceiver): Promise<void> {
    const savedCrystal = await db.getSetting(CRYSTAL_KEY)
    if (savedCrystal !== undefined) {
        const settings = parse<CrystalAppSettings>(savedCrystal)
        if (settings && typeof settings.apiUrl === 'string' && typeof settings.clientId === 'string' && typeof settings.clientSecret === 'string') {
            crystal.setSettings(settings)
        } else {
            console.warn('Ignoring the saved Partner API settings: enter them again on the page')
        }
    }

    const savedSecrets = await db.getSetting(WEBHOOK_SECRETS_KEY)
    if (savedSecrets !== undefined) {
        const secrets = parse<string[]>(savedSecrets)
        try {
            if (!Array.isArray(secrets) || !secrets.every(secret => typeof secret === 'string')) throw new Error('not a list of keys')
            webhooks.setSecrets(secrets)
        } catch (e) {
            console.warn(`Ignoring the saved webhook secret (${e instanceof Error ? e.message : String(e)}): enter it again on the page`)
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

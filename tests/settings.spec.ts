import { describe, expect, it } from 'vitest'
import { parseScopeChoices } from '../server/example/scopes.js'
import { loadConfig } from '../server/config.js'
import { WebhookReceiver } from '../server/crystal/webhooks.js'
import { openDatabase } from '../server/db/Database.js'
import { ExampleSettings, MissingCredentialsError, normalizeApiUrl } from '../server/example/settings.js'

describe('ExampleSettings', () => {
    it('needs settings before they can be used, and saves and loads them', async () => {
        const db = await openDatabase({ kind: 'memory' })
        const settings = new ExampleSettings(db, new WebhookReceiver([], () => {}))
        expect(settings.clientId).toBeUndefined()
        expect(() => settings.crystalSettings()).toThrow(MissingCredentialsError)

        await settings.setCrystal({ apiUrl: 'https://crystal.test', clientId: 'client-2', clientSecret: 'secret-abcd' })
        await settings.setWebhookSecrets(['whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'])
        expect(settings.clientSecretHint).toBe('abcd')

        const webhooks = new WebhookReceiver([], () => {})
        const restarted = new ExampleSettings(db, webhooks)
        await restarted.load()
        expect(restarted.crystalSettings()).toEqual({ apiUrl: 'https://crystal.test', clientId: 'client-2', clientSecret: 'secret-abcd' })
        expect(webhooks.keyHints).toEqual(['LaSw'])

        await restarted.setCrystal(undefined)
        expect(restarted.clientId).toBeUndefined()
    })

    it('reads a Partner API URL as typed', () => {
        expect(normalizeApiUrl(' https://crystal.test/ ')).toBe('https://crystal.test')
        expect(normalizeApiUrl('http://localhost:8083')).toBe('http://localhost:8083')
        expect(normalizeApiUrl('https://example.test/partner/?x=1#y')).toBe('https://example.test/partner')
        expect(normalizeApiUrl('crystal.test')).toBeUndefined()
        expect(normalizeApiUrl('ftp://crystal.test')).toBeUndefined()
        expect(normalizeApiUrl('')).toBeUndefined()
    })
})

describe('loadConfig', () => {
    it('says which settings are missing', () => {
        expect(() => loadConfig({})).toThrow('Missing APP_URL, SESSION_SECRET')
    })
})

describe('parseScopeChoices', () => {
    it('keeps known scopes in the list order and drops unknown ones', () => {
        expect(parseScopeChoices('chemicals:write  vessels:read admin:all')).toEqual(['vessels:read', 'chemicals:write'])
        expect(parseScopeChoices('')).toEqual([])
        expect(parseScopeChoices(['vessels:read'])).toEqual([])
    })
})

import { describe, expect, it } from 'vitest'
import { loadConfig } from '../server/config.js'
import { parseScopeChoices } from '../server/example/scopes.js'

const base = { APP_URL: 'x', SESSION_SECRET: 'x', CRYSTAL_API_URL: 'https://crystal.test', CRYSTAL_CLIENT_ID: 'client-1', CRYSTAL_CLIENT_SECRET: 'secret-1' }

describe('loadConfig', () => {
    it('says which settings are missing', () => {
        expect(() => loadConfig({})).toThrow('Missing CRYSTAL_API_URL, CRYSTAL_CLIENT_ID, CRYSTAL_CLIENT_SECRET, APP_URL, SESSION_SECRET')
    })

    it('reads the Partner API URL, client ID and secret', () => {
        expect(loadConfig(base).crystal).toEqual({ apiUrl: 'https://crystal.test', clientId: 'client-1', clientSecret: 'secret-1' })
    })

    it('reads a Partner API URL without its trailing slash, query or fragment, and rejects one that isn\'t http(s)', () => {
        expect(loadConfig({ ...base, CRYSTAL_API_URL: ' https://example.test/partner/?x=1#y ' }).crystal.apiUrl).toBe('https://example.test/partner')
        expect(loadConfig({ ...base, CRYSTAL_API_URL: 'http://localhost:8083/' }).crystal.apiUrl).toBe('http://localhost:8083')
        expect(() => loadConfig({ ...base, CRYSTAL_API_URL: 'crystal.test' })).toThrow('CRYSTAL_API_URL')
        expect(() => loadConfig({ ...base, CRYSTAL_API_URL: 'ftp://crystal.test' })).toThrow('CRYSTAL_API_URL')
    })

    it('reads one webhook key or several separated by spaces or commas', () => {
        expect(loadConfig(base).webhookSecrets).toEqual([])
        expect(loadConfig({ ...base, CRYSTAL_WEBHOOK_SECRET: 'whsec_a' }).webhookSecrets).toEqual(['whsec_a'])
        expect(loadConfig({ ...base, CRYSTAL_WEBHOOK_SECRET: ' whsec_a, whsec_b  whsec_c ' }).webhookSecrets).toEqual(['whsec_a', 'whsec_b', 'whsec_c'])
    })
})

describe('database config', () => {
    it('defaults to memory', () => {
        expect(loadConfig(base).database).toEqual({ kind: 'memory' })
    })

    it('reads sqlite and postgres settings', () => {
        expect(loadConfig({ ...base, DATABASE: 'sqlite' }).database).toEqual({ kind: 'sqlite', file: 'data/example.sqlite' })
        expect(loadConfig({ ...base, DATABASE: 'postgres', DATABASE_URL: 'postgres://db/x' }).database).toEqual({ kind: 'postgres', url: 'postgres://db/x' })
    })

    it('requires DATABASE_URL for postgres, and rejects unknown kinds', () => {
        expect(() => loadConfig({ ...base, DATABASE: 'postgres' })).toThrow('DATABASE_URL')
        expect(() => loadConfig({ ...base, DATABASE: 'mongo' })).toThrow('memory, sqlite, postgres')
    })
})

describe('tunnel detection config', () => {
    it('is on by default, and off by default in production', () => {
        expect(loadConfig(base).detectTunnel).toBe(true)
        expect(loadConfig({ ...base, NODE_ENV: 'production' }).detectTunnel).toBe(false)
    })

    it('follows DETECT_TUNNEL either way, and rejects other values', () => {
        expect(loadConfig({ ...base, DETECT_TUNNEL: 'false' }).detectTunnel).toBe(false)
        expect(loadConfig({ ...base, NODE_ENV: 'production', DETECT_TUNNEL: 'true' }).detectTunnel).toBe(true)
        expect(() => loadConfig({ ...base, DETECT_TUNNEL: 'maybe' })).toThrow('DETECT_TUNNEL must be true or false')
    })
})

describe('parseScopeChoices', () => {
    it('keeps known scopes in the list order and drops unknown ones', () => {
        expect(parseScopeChoices('chemicals:write  vessels:read admin:all')).toEqual(['vessels:read', 'chemicals:write'])
        expect(parseScopeChoices('')).toEqual([])
        expect(parseScopeChoices(['vessels:read'])).toEqual([])
    })
})

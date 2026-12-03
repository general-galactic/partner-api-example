import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase, type Database, type DatabaseConfig, type Pool, type PoolLink } from '../server/db/Database.js'
import { loadConfig } from '../server/config.js'

/**
 * Every implementation behaves the same. Postgres runs only with TEST_DATABASE_URL set (it drops and recreates the
 * pools, settings and sessions tables there), e.g. TEST_DATABASE_URL=postgres://localhost:5432/partner_example_test npm test
 */
const configs: { name: string, config: DatabaseConfig }[] = [
    { name: 'memory', config: { kind: 'memory' } },
    { name: 'sqlite', config: { kind: 'sqlite', file: ':memory:' } },
]
const postgresUrl = process.env.TEST_DATABASE_URL
if (postgresUrl) configs.push({ name: 'postgres', config: { kind: 'postgres', url: postgresUrl } })

const link = (linkId: string, publicVesselId: string): PoolLink => ({ linkId, publicVesselId, name: `Crystal ${publicVesselId}`, linkedAt: '2026-12-02T10:00:00.000Z' })
const pool = (id: string, createdAt: string): Pool => ({ id, name: `Pool ${id}`, createdAt })

describe.each(configs)('$name database', ({ config }) => {
    let db: Database

    beforeAll(async () => {
        if (config.kind === 'postgres') {
            const pg = await import('pg')
            const client = new pg.default.Client({ connectionString: config.url })
            await client.connect()
            await client.query('DROP TABLE IF EXISTS pools, settings, sessions')
            await client.end()
        }
        db = await openDatabase(config)
    })
    afterAll(async () => {
        await db.close()
    })

    it('creates, lists (oldest first), gets and deletes pools', async () => {
        await db.createPool(pool('b', '2026-12-02T09:00:01.000Z'))
        const created = await db.createPool(pool('a', '2026-12-02T09:00:00.000Z'))

        expect(created).toEqual(pool('a', '2026-12-02T09:00:00.000Z'))
        expect((await db.listPools()).map(p => p.id)).toEqual(['a', 'b'])
        expect(await db.getPool('a')).toEqual(created)
        expect(await db.getPool('nope')).toBeUndefined()

        expect(await db.deletePool('a')).toBe(true)
        expect(await db.deletePool('a')).toBe(false)
        expect(await db.deletePool('b')).toBe(true)
        expect(await db.listPools()).toEqual([])
    })

    it('saves, replaces and deletes settings', async () => {
        expect(await db.getSetting('k')).toBeUndefined()
        await db.setSetting('k', 'one')
        await db.setSetting('k', 'two')
        expect(await db.getSetting('k')).toBe('two')
        await db.setSetting('k', null)
        expect(await db.getSetting('k')).toBeUndefined()
    })

    it('keeps sessions until they expire', async () => {
        const now = new Date('2026-12-02T10:00:00.000Z')
        const later = new Date('2026-12-02T11:00:00.000Z')
        await db.setSession('s1', '{"a":1}', later)
        await db.setSession('s1', '{"a":2}', later)
        expect(await db.getSession('s1', now)).toBe('{"a":2}')
        expect(await db.getSession('s1', later)).toBeUndefined()
        expect(await db.getSession('s1', now)).toBeUndefined()

        await db.setSession('s2', '{}', later)
        await db.deleteSession('s2')
        expect(await db.getSession('s2', now)).toBeUndefined()
    })

    it('links and unlinks a pool', async () => {
        await db.createPool(pool('c', '2026-12-02T09:00:00.000Z'))

        expect(await db.setPoolLink('c', link('link-1', 'v1'))).toEqual({ ...pool('c', '2026-12-02T09:00:00.000Z'), crystal: link('link-1', 'v1') })
        expect((await db.getPool('c'))?.crystal).toEqual(link('link-1', 'v1'))

        const unlinked = await db.setPoolLink('c', null)
        expect(unlinked).toEqual(pool('c', '2026-12-02T09:00:00.000Z'))
        expect(await db.setPoolLink('nope', link('link-1', 'v1'))).toBeUndefined()
        await db.deletePool('c')
    })

    it('clears every pool linked through one Crystal link', async () => {
        await db.createPool(pool('d', '2026-12-02T09:00:00.000Z'))
        await db.createPool(pool('e', '2026-12-02T09:00:01.000Z'))
        await db.createPool(pool('f', '2026-12-02T09:00:02.000Z'))
        await db.setPoolLink('d', link('link-1', 'v1'))
        await db.setPoolLink('e', link('link-1', 'v2'))
        await db.setPoolLink('f', link('link-2', 'v3'))

        expect(await db.clearLink('link-1')).toBe(2)

        expect((await db.listPools()).map(p => [p.id, p.crystal?.linkId])).toEqual([['d', undefined], ['e', undefined], ['f', 'link-2']])
    })
})

describe('tunnel detection config', () => {
    const base = { APP_URL: 'x', SESSION_SECRET: 'x' }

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

describe('database config', () => {
    const base = { APP_URL: 'x', SESSION_SECRET: 'x' }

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

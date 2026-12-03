import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Database, Pool, PoolLink } from './Database.js'

/** Pools in a SQLite file, with Node's built-in node:sqlite (no extra dependency). */
export class SqliteDatabase implements Database {
    readonly kind = 'sqlite'

    private constructor(private readonly db: DatabaseSync) {}

    /** `file`: a path (its folder is created), or :memory: */
    static open(file: string): SqliteDatabase {
        if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
        const db = new DatabaseSync(file)
        db.exec(`
            CREATE TABLE IF NOT EXISTS pools (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                created_at TEXT NOT NULL,
                crystal_link_id TEXT,
                crystal_public_vessel_id TEXT,
                crystal_name TEXT,
                crystal_linked_at TEXT
            );
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                sid TEXT PRIMARY KEY,
                data TEXT NOT NULL,
                expires_at TEXT NOT NULL
            );
        `)
        return new SqliteDatabase(db)
    }

    listPools(): Promise<Pool[]> {
        const rows = this.db.prepare('SELECT * FROM pools ORDER BY created_at, id').all() as unknown as PoolRow[]
        return Promise.resolve(rows.map(toPool))
    }

    getPool(id: string): Promise<Pool | undefined> {
        const row = this.db.prepare('SELECT * FROM pools WHERE id = ?').get(id) as unknown as PoolRow | undefined
        return Promise.resolve(row && toPool(row))
    }

    createPool(pool: Pool): Promise<Pool> {
        this.db.prepare(`
            INSERT INTO pools (id, name, created_at, crystal_link_id, crystal_public_vessel_id, crystal_name, crystal_linked_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(pool.id, pool.name, pool.createdAt, ...linkColumns(pool.crystal ?? null))
        return this.getPool(pool.id).then(created => created!)
    }

    deletePool(id: string): Promise<boolean> {
        const { changes } = this.db.prepare('DELETE FROM pools WHERE id = ?').run(id)
        return Promise.resolve(Number(changes) > 0)
    }

    setPoolLink(id: string, link: PoolLink | null): Promise<Pool | undefined> {
        this.db.prepare(`
            UPDATE pools SET crystal_link_id = ?, crystal_public_vessel_id = ?, crystal_name = ?, crystal_linked_at = ?
            WHERE id = ?
        `).run(...linkColumns(link), id)
        return this.getPool(id)
    }

    clearLink(linkId: string): Promise<number> {
        const { changes } = this.db.prepare(`
            UPDATE pools SET crystal_link_id = NULL, crystal_public_vessel_id = NULL, crystal_name = NULL, crystal_linked_at = NULL
            WHERE crystal_link_id = ?
        `).run(linkId)
        return Promise.resolve(Number(changes))
    }

    getSetting(key: string): Promise<string | undefined> {
        const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
        return Promise.resolve(row?.value)
    }

    setSetting(key: string, value: string | null): Promise<void> {
        if (value === null) this.db.prepare('DELETE FROM settings WHERE key = ?').run(key)
        else this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value)
        return Promise.resolve()
    }

    getSession(sid: string, now: Date): Promise<string | undefined> {
        // ISO timestamps in UTC sort as text
        this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now.toISOString())
        const row = this.db.prepare('SELECT data FROM sessions WHERE sid = ?').get(sid) as { data: string } | undefined
        return Promise.resolve(row?.data)
    }

    setSession(sid: string, data: string, expiresAt: Date): Promise<void> {
        this.db.prepare(`
            INSERT INTO sessions (sid, data, expires_at) VALUES (?, ?, ?)
            ON CONFLICT (sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at
        `).run(sid, data, expiresAt.toISOString())
        return Promise.resolve()
    }

    deleteSession(sid: string): Promise<void> {
        this.db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid)
        return Promise.resolve()
    }

    close(): Promise<void> {
        this.db.close()
        return Promise.resolve()
    }
}

type PoolRow = {
    id: string
    name: string
    created_at: string
    crystal_link_id: string | null
    crystal_public_vessel_id: string | null
    crystal_name: string | null
    crystal_linked_at: string | null
}

function linkColumns(link: PoolLink | null): [string | null, string | null, string | null, string | null] {
    return link ? [link.linkId, link.publicVesselId, link.name, link.linkedAt] : [null, null, null, null]
}

function toPool(row: PoolRow): Pool {
    const pool: Pool = { id: row.id, name: row.name, createdAt: row.created_at }
    if (row.crystal_link_id !== null) {
        pool.crystal = {
            linkId: row.crystal_link_id,
            publicVesselId: row.crystal_public_vessel_id ?? '',
            name: row.crystal_name ?? '',
            linkedAt: row.crystal_linked_at ?? '',
        }
    }
    return pool
}

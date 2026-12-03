import pg from 'pg'
import type { Database, Pool, PoolLink } from './Database.js'

/** Pools in Postgres, with the `pg` package. Set DATABASE_URL (postgres://…). */
export class PostgresDatabase implements Database {
    readonly kind = 'postgres'

    private constructor(private readonly pool: pg.Pool) {}

    static async open(url: string): Promise<PostgresDatabase> {
        const connections = new pg.Pool({ connectionString: url, max: 5 })
        await connections.query(`
            CREATE TABLE IF NOT EXISTS pools (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL,
                crystal_link_id TEXT,
                crystal_public_vessel_id TEXT,
                crystal_name TEXT,
                crystal_linked_at TIMESTAMPTZ
            );
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                sid TEXT PRIMARY KEY,
                data TEXT NOT NULL,
                expires_at TIMESTAMPTZ NOT NULL
            );
        `)
        return new PostgresDatabase(connections)
    }

    async listPools(): Promise<Pool[]> {
        const { rows } = await this.pool.query<PoolRow>('SELECT * FROM pools ORDER BY created_at, id')
        return rows.map(toPool)
    }

    async getPool(id: string): Promise<Pool | undefined> {
        const { rows } = await this.pool.query<PoolRow>('SELECT * FROM pools WHERE id = $1', [id])
        return rows[0] && toPool(rows[0])
    }

    async createPool(pool: Pool): Promise<Pool> {
        const { rows } = await this.pool.query<PoolRow>(`
            INSERT INTO pools (id, name, created_at, crystal_link_id, crystal_public_vessel_id, crystal_name, crystal_linked_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            RETURNING *
        `, [pool.id, pool.name, pool.createdAt, ...linkColumns(pool.crystal ?? null)])
        return toPool(rows[0])
    }

    async deletePool(id: string): Promise<boolean> {
        const { rowCount } = await this.pool.query('DELETE FROM pools WHERE id = $1', [id])
        return (rowCount ?? 0) > 0
    }

    async setPoolLink(id: string, link: PoolLink | null): Promise<Pool | undefined> {
        const { rows } = await this.pool.query<PoolRow>(`
            UPDATE pools SET crystal_link_id = $1, crystal_public_vessel_id = $2, crystal_name = $3, crystal_linked_at = $4
            WHERE id = $5
            RETURNING *
        `, [...linkColumns(link), id])
        return rows[0] && toPool(rows[0])
    }

    async clearLink(linkId: string): Promise<number> {
        const { rowCount } = await this.pool.query(`
            UPDATE pools SET crystal_link_id = NULL, crystal_public_vessel_id = NULL, crystal_name = NULL, crystal_linked_at = NULL
            WHERE crystal_link_id = $1
        `, [linkId])
        return rowCount ?? 0
    }

    async getSetting(key: string): Promise<string | undefined> {
        const { rows } = await this.pool.query<{ value: string }>('SELECT value FROM settings WHERE key = $1', [key])
        return rows[0]?.value
    }

    async setSetting(key: string, value: string | null): Promise<void> {
        if (value === null) await this.pool.query('DELETE FROM settings WHERE key = $1', [key])
        else await this.pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [key, value])
    }

    async getSession(sid: string, now: Date): Promise<string | undefined> {
        await this.pool.query('DELETE FROM sessions WHERE expires_at <= $1', [now])
        const { rows } = await this.pool.query<{ data: string }>('SELECT data FROM sessions WHERE sid = $1', [sid])
        return rows[0]?.data
    }

    async setSession(sid: string, data: string, expiresAt: Date): Promise<void> {
        await this.pool.query(`
            INSERT INTO sessions (sid, data, expires_at) VALUES ($1, $2, $3)
            ON CONFLICT (sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at
        `, [sid, data, expiresAt])
    }

    async deleteSession(sid: string): Promise<void> {
        await this.pool.query('DELETE FROM sessions WHERE sid = $1', [sid])
    }

    async close(): Promise<void> {
        await this.pool.end()
    }
}

type PoolRow = {
    id: string
    name: string
    created_at: Date
    crystal_link_id: string | null
    crystal_public_vessel_id: string | null
    crystal_name: string | null
    crystal_linked_at: Date | null
}

function linkColumns(link: PoolLink | null): [string | null, string | null, string | null, string | null] {
    return link ? [link.linkId, link.publicVesselId, link.name, link.linkedAt] : [null, null, null, null]
}

function toPool(row: PoolRow): Pool {
    const pool: Pool = { id: row.id, name: row.name, createdAt: row.created_at.toISOString() }
    if (row.crystal_link_id !== null) {
        pool.crystal = {
            linkId: row.crystal_link_id,
            publicVesselId: row.crystal_public_vessel_id ?? '',
            name: row.crystal_name ?? '',
            linkedAt: row.crystal_linked_at?.toISOString() ?? '',
        }
    }
    return pool
}

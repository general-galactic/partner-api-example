import type { Database, Pool, PoolLink } from './Database.js'

/** Keeps pools in memory: gone when the server restarts. The default, so the example runs with no setup. */
export class MemoryDatabase implements Database {
    readonly kind = 'memory'
    private readonly pools = new Map<string, Pool>()
    private readonly settings = new Map<string, string>()
    private readonly sessions = new Map<string, { data: string, expiresAt: Date }>()

    listPools(): Promise<Pool[]> {
        const pools = [...this.pools.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
        return Promise.resolve(pools.map(copy))
    }

    getPool(id: string): Promise<Pool | undefined> {
        const pool = this.pools.get(id)
        return Promise.resolve(pool && copy(pool))
    }

    createPool(pool: Pool): Promise<Pool> {
        if (this.pools.has(pool.id)) return Promise.reject(new Error(`Pool ${pool.id} already exists`))
        this.pools.set(pool.id, copy(pool))
        return Promise.resolve(copy(pool))
    }

    deletePool(id: string): Promise<boolean> {
        return Promise.resolve(this.pools.delete(id))
    }

    setPoolLink(id: string, link: PoolLink | null): Promise<Pool | undefined> {
        const pool = this.pools.get(id)
        if (!pool) return Promise.resolve(undefined)
        if (link) pool.crystal = { ...link }
        else delete pool.crystal
        return Promise.resolve(copy(pool))
    }

    clearLink(linkId: string): Promise<number> {
        let count = 0
        for (const pool of this.pools.values()) {
            if (pool.crystal?.linkId === linkId) {
                delete pool.crystal
                count++
            }
        }
        return Promise.resolve(count)
    }

    getSetting(key: string): Promise<string | undefined> {
        return Promise.resolve(this.settings.get(key))
    }

    setSetting(key: string, value: string | null): Promise<void> {
        if (value === null) this.settings.delete(key)
        else this.settings.set(key, value)
        return Promise.resolve()
    }

    getSession(sid: string, now: Date): Promise<string | undefined> {
        const session = this.sessions.get(sid)
        if (session && session.expiresAt <= now) {
            this.sessions.delete(sid)
            return Promise.resolve(undefined)
        }
        return Promise.resolve(session?.data)
    }

    setSession(sid: string, data: string, expiresAt: Date): Promise<void> {
        this.sessions.set(sid, { data, expiresAt })
        return Promise.resolve()
    }

    deleteSession(sid: string): Promise<void> {
        this.sessions.delete(sid)
        return Promise.resolve()
    }

    close(): Promise<void> {
        return Promise.resolve()
    }
}

/** Callers get copies, like they would from a real database */
function copy(pool: Pool): Pool {
    return { ...pool, ...(pool.crystal ? { crystal: { ...pool.crystal } } : {}) }
}

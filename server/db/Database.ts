/**
 * The example's own data: your pools, and which Crystal pool each one is linked to. A real integration has its own
 * database already; this shows what it needs to keep for Crystal.
 *
 * Pick the implementation with DATABASE in .env: memory (the default, gone on restart), sqlite or postgres.
 *
 * It also keeps the example's own settings (the Partner API URL, client ID and secrets entered on the page) and its
 * browser sessions, so they survive a restart with sqlite or postgres. A real integration keeps its client secret in a
 * secret manager, not next to its data, and never takes it from a web page.
 */

export const DATABASE_KINDS = ['memory', 'sqlite', 'postgres'] as const
export type DatabaseKind = typeof DATABASE_KINDS[number]

/** One of your pools. In a real integration, pools belong to your users; this example has no users. */
export type Pool = {
    /** Your ID for the pool. Crystal stores it as the pool's externalId, and webhooks and API calls use it. */
    id: string
    /** Your name for the pool. Crystal stores it as externalName and shows it to the account owner. */
    name: string
    createdAt: string
    /** Set once the pool is linked to a Crystal pool */
    crystal?: PoolLink
}

export type PoolLink = {
    /** The Crystal link (the linked Crystal account) the pool was linked through: its tokens are the ones to use */
    linkId: string
    publicVesselId: string
    /** Crystal's name for the pool, to show next to yours */
    name: string
    linkedAt: string
}

export interface Database {
    readonly kind: DatabaseKind
    /** Oldest first */
    listPools(): Promise<Pool[]>
    getPool(id: string): Promise<Pool | undefined>
    createPool(pool: Pool): Promise<Pool>
    /** False if there was no such pool */
    deletePool(id: string): Promise<boolean>
    /** Links the pool to a Crystal pool, or unlinks it (null). Undefined if there's no such pool. */
    setPoolLink(id: string, link: PoolLink | null): Promise<Pool | undefined>
    /** Unlinks every pool linked through a Crystal link, e.g. after disconnecting it. Returns how many. */
    clearLink(linkId: string): Promise<number>
    /** A setting saved by setSetting, or undefined */
    getSetting(key: string): Promise<string | undefined>
    /** Saves a setting, or deletes it (null) */
    setSetting(key: string, value: string | null): Promise<void>
    /** A browser session's data (express-session's JSON), or undefined if there's none or it has expired */
    getSession(sid: string, now: Date): Promise<string | undefined>
    setSession(sid: string, data: string, expiresAt: Date): Promise<void>
    deleteSession(sid: string): Promise<void>
    close(): Promise<void>
}

export type DatabaseConfig =
    | { kind: 'memory' }
    | { kind: 'sqlite', file: string }
    | { kind: 'postgres', url: string }

/** Opens the configured database, creating its table if needed. Imports only the driver it uses. */
export async function openDatabase(config: DatabaseConfig): Promise<Database> {
    switch (config.kind) {
        case 'memory': {
            const { MemoryDatabase } = await import('./MemoryDatabase.js')
            return new MemoryDatabase()
        }
        case 'sqlite': {
            const { SqliteDatabase } = await import('./SqliteDatabase.js')
            return SqliteDatabase.open(config.file)
        }
        case 'postgres': {
            const { PostgresDatabase } = await import('./PostgresDatabase.js')
            return PostgresDatabase.open(config.url)
        }
    }
}

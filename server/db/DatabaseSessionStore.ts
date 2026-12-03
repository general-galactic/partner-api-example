import session from 'express-session'
import type { Database } from './Database.js'

/** How long a session lasts without being used. Each request pushes it back. */
export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Keeps express-session's sessions in the example's database, so a restart doesn't sign you out of your Crystal link
 * (with sqlite or postgres). The sessions hold Crystal tokens: in production, use a store you'd trust with them.
 */
export class DatabaseSessionStore extends session.Store {
    constructor(private readonly db: Database, private readonly now: () => Date = () => new Date()) {
        super()
    }

    override get(sid: string, callback: (error: unknown, session?: session.SessionData | null) => void): void {
        this.db.getSession(sid, this.now())
            .then(data => callback(null, data === undefined ? null : JSON.parse(data) as session.SessionData))
            .catch((e: unknown) => callback(e))
    }

    override set(sid: string, data: session.SessionData, callback?: (error?: unknown) => void): void {
        this.db.setSession(sid, JSON.stringify(data), this.expiresAt(data))
            .then(() => callback?.())
            .catch((e: unknown) => callback?.(e))
    }

    override destroy(sid: string, callback?: (error?: unknown) => void): void {
        this.db.deleteSession(sid)
            .then(() => callback?.())
            .catch((e: unknown) => callback?.(e))
    }

    override touch(sid: string, data: session.SessionData, callback?: () => void): void {
        this.set(sid, data, () => callback?.())
    }

    private expiresAt(data: session.SessionData): Date {
        const expires = data.cookie.expires
        return expires ? new Date(expires) : new Date(this.now().getTime() + SESSION_LIFETIME_MS)
    }
}

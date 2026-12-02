import { DATABASE_KINDS, type DatabaseConfig, type DatabaseKind } from './db/Database.js'
import { parseWebhookSecrets } from './webhooks.js'

/** Settings from .env (see .env.example). */
export type Config = {
    crystalApiUrl: string
    clientId: string
    clientSecret: string
    appUrl: string
    sessionSecret: string
    port: number
    /** Your webhook signing keys (whsec_…). Empty until you set CRYSTAL_WEBHOOK_SECRET. */
    webhookSecrets: string[]
    database: DatabaseConfig
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
    const missing: string[] = []
    const required = (name: string): string => {
        const value = env[name]
        if (value === undefined || value === '') missing.push(name)
        return value ?? ''
    }

    const config: Config = {
        crystalApiUrl: required('CRYSTAL_API_URL').replace(/\/$/, ''),
        clientId: required('CRYSTAL_CLIENT_ID'),
        clientSecret: required('CRYSTAL_CLIENT_SECRET'),
        appUrl: required('APP_URL').replace(/\/$/, ''),
        sessionSecret: required('SESSION_SECRET'),
        port: Number(env.PORT ?? 5191),
        webhookSecrets: parseWebhookSecrets(env.CRYSTAL_WEBHOOK_SECRET),
        database: databaseConfig(env, required),
    }
    if (missing.length > 0) {
        throw new Error(`Missing ${missing.join(', ')}. Copy .env.example to .env and fill it in.`)
    }
    return config
}

/** DATABASE: memory (the default), sqlite (SQLITE_FILE, default data/example.sqlite) or postgres (DATABASE_URL) */
function databaseConfig(env: NodeJS.ProcessEnv, required: (name: string) => string): DatabaseConfig {
    const kind = (env.DATABASE === undefined || env.DATABASE === '' ? 'memory' : env.DATABASE) as DatabaseKind
    switch (kind) {
        case 'memory': return { kind }
        case 'sqlite': return { kind, file: env.SQLITE_FILE || 'data/example.sqlite' }
        case 'postgres': return { kind, url: required('DATABASE_URL') }
        default: throw new Error(`DATABASE must be ${DATABASE_KINDS.join(', ')}, not ${String(env.DATABASE)}`)
    }
}

/** The redirect URI registered with Crystal. It must match exactly, so it's built in one place. */
export function redirectUri(config: Config): string {
    return `${config.appUrl}/api/crystal/callback`
}

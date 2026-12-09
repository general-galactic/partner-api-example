import { existsSync } from 'node:fs'
import type { CrystalAppSettings } from './crystal/oauth.js'
import { DATABASE_KINDS, type DatabaseConfig, type DatabaseKind } from './db/Database.js'

/** Settings from .env (see .env.example). */
export type Config = {
    /** The Partner API URL (CRYSTAL_API_URL), and your app's client ID and secret there (CRYSTAL_CLIENT_ID, CRYSTAL_CLIENT_SECRET) */
    crystal: CrystalAppSettings
    /**
     * Your webhook signing keys (CRYSTAL_WEBHOOK_SECRET): one whsec_… key, or two separated by a space while you switch
     * keys. Optional: webhooks are rejected until it's set.
     */
    webhookSecrets: string[]
    appUrl: string
    sessionSecret: string
    port: number
    database: DatabaseConfig
    /** This server's public origin (PUBLIC_URL), for webhooks. Optional: an ngrok or cloudflared quick tunnel is found without it. */
    publicUrl?: string
    /**
     * Look for an ngrok or cloudflared quick tunnel on this machine to find publicUrl (DETECT_TUNNEL). Only makes sense when
     * running locally: on by default, off when NODE_ENV=production (npm start).
     */
    detectTunnel: boolean
}

/**
 * Loads the env file into process.env: ENV_FILE if set (e.g. ENV_FILE=.env.staging npm run dev), otherwise .env if it
 * exists. Variables already set in the environment win over the file.
 */
export function loadEnvFile(env: NodeJS.ProcessEnv = process.env): void {
    const file = env.ENV_FILE || '.env'
    if (!existsSync(file)) {
        if (env.ENV_FILE) throw new Error(`ENV_FILE is ${file}, which doesn't exist`)
        return
    }
    process.loadEnvFile(file)
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
    const missing: string[] = []
    const required = (name: string): string => {
        const value = env[name]
        if (value === undefined || value === '') missing.push(name)
        return value ?? ''
    }

    const config: Config = {
        crystal: {
            apiUrl: apiUrlSetting(required('CRYSTAL_API_URL')),
            clientId: required('CRYSTAL_CLIENT_ID'),
            clientSecret: required('CRYSTAL_CLIENT_SECRET'),
        },
        webhookSecrets: (env.CRYSTAL_WEBHOOK_SECRET ?? '').split(/[\s,]+/).filter(secret => secret !== ''),
        appUrl: required('APP_URL').replace(/\/$/, ''),
        sessionSecret: required('SESSION_SECRET'),
        port: Number(env.PORT ?? 5191),
        database: databaseConfig(env, required),
        publicUrl: env.PUBLIC_URL || undefined,
        detectTunnel: booleanSetting(env, 'DETECT_TUNNEL', env.NODE_ENV !== 'production'),
    }
    if (missing.length > 0) {
        throw new Error(`Missing ${missing.join(', ')}. Copy .env.example to .env and fill it in.`)
    }
    return config
}

/** A Partner API base URL: http(s) only, without a trailing slash, query or fragment. Blank stays blank (reported missing). */
function apiUrlSetting(value: string): string {
    if (value === '') return value
    let url: URL
    try {
        url = new URL(value.trim())
    } catch {
        throw new Error(`CRYSTAL_API_URL must be a URL, not ${value}`)
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error(`CRYSTAL_API_URL must start with https:// (or http:// locally), not ${value}`)
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '')
}

/** true/false (also 1/0, yes/no). Unset or blank: `fallback`. */
function booleanSetting(env: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean {
    const value = env[name]?.trim().toLowerCase()
    if (value === undefined || value === '') return fallback
    if (['true', '1', 'yes'].includes(value)) return true
    if (['false', '0', 'no'].includes(value)) return false
    throw new Error(`${name} must be true or false, not ${env[name]}`)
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

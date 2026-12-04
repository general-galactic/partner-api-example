/**
 * This server's public origin, for the webhook URL to give Crystal. Crystal calls webhooks from the internet, so they
 * need a public HTTPS URL; locally that's usually a tunnel.
 *
 * 1. PUBLIC_URL in .env, if set (e.g. a named tunnel or a deployed server).
 * 2. A tunnel running on this machine, unless DETECT_TUNNEL is off (it's off by default with NODE_ENV=production: a
 *    hosted server has no tunnel, and shouldn't probe local ports).
 *
 *    ngrok (`ngrok http 5191`): the agent's local API on 127.0.0.1:4040 (the next agent takes 4041, and so on) lists
 *    its tunnels at /api/tunnels, each with its public_url and the local address it forwards to (config.addr). Only an
 *    https tunnel to this server's port counts.
 *
 *    cloudflared, if no ngrok tunnel is found. For a quick tunnel
 *    (`cloudflared tunnel --url http://localhost:5191`), cloudflared serves its metrics on 127.0.0.1:20241 (or the next
 *    free port up to 20245), and /quicktunnel there answers {"hostname": "…trycloudflare.com"}. That only shows a
 *    tunnel is running, not where it points: check that its --url is this server's port.
 */

export type PublicUrl = { url: string, source: 'env' | 'ngrok' | 'cloudflared' }

const NGROK_API_PORTS = [4040, 4041, 4042]
const CLOUDFLARED_METRICS_PORTS = [20241, 20242, 20243, 20244, 20245]
/** The page asks every few seconds; asking cloudflared that often isn't needed */
const CACHE_MS = 10_000

let cached: { at: number, value: PublicUrl | undefined } | undefined

/** `port`: this server's port, to pick the ngrok tunnel that forwards to it */
export async function findPublicUrl(configured: string | undefined, detectTunnel: boolean, port: number, now = Date.now()): Promise<PublicUrl | undefined> {
    if (configured) return { url: configured.replace(/\/$/, ''), source: 'env' }
    if (!detectTunnel) return undefined
    if (cached && now - cached.at < CACHE_MS) return cached.value
    cached = { at: now, value: await detectTunnelUrl(port) }
    return cached.value
}

async function detectTunnelUrl(port: number): Promise<PublicUrl | undefined> {
    const ngrok = await ngrokTunnelUrl(port)
    if (ngrok) return { url: ngrok, source: 'ngrok' }
    const hostname = await cloudflaredQuickTunnelHostname()
    return hostname ? { url: `https://${hostname}`, source: 'cloudflared' } : undefined
}

async function ngrokTunnelUrl(port: number): Promise<string | undefined> {
    for (const apiPort of NGROK_API_PORTS) {
        try {
            const response = await fetch(`http://127.0.0.1:${apiPort}/api/tunnels`, { signal: AbortSignal.timeout(300) })
            if (!response.ok) continue
            const url = pickNgrokTunnel(await response.json(), port)
            if (url) return url
        } catch {
            // No ngrok agent on this port
        }
    }
    return undefined
}

/**
 * The public URL of an https tunnel that forwards to `port` on this machine, from ngrok's /api/tunnels answer.
 * config.addr is however it was given: `5191`, `localhost:5191` or `http://localhost:5191`.
 */
export function pickNgrokTunnel(body: unknown, port: number): string | undefined {
    const tunnels = (body as { tunnels?: unknown } | undefined)?.tunnels
    if (!Array.isArray(tunnels)) return undefined
    for (const tunnel of tunnels as { public_url?: unknown, config?: { addr?: unknown } }[]) {
        const publicUrl = tunnel.public_url
        const addr = tunnel.config?.addr
        if (typeof publicUrl !== 'string' || !publicUrl.startsWith('https://') || typeof addr !== 'string') continue
        if (forwardsToPort(addr, port)) return publicUrl.replace(/\/$/, '')
    }
    return undefined
}

function forwardsToPort(addr: string, port: number): boolean {
    const match = /^(?:https?:\/\/)?(?:(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):)?(\d+)\/?$/.exec(addr)
    return match !== null && Number(match[2]) === port
}

async function cloudflaredQuickTunnelHostname(): Promise<string | undefined> {
    for (const port of CLOUDFLARED_METRICS_PORTS) {
        try {
            const response = await fetch(`http://127.0.0.1:${port}/quicktunnel`, { signal: AbortSignal.timeout(300) })
            if (!response.ok) continue
            const { hostname } = await response.json() as { hostname?: unknown }
            // A named tunnel answers with an empty hostname
            if (typeof hostname === 'string' && hostname !== '') return hostname
        } catch {
            // Nothing on this port
        }
    }
    return undefined
}

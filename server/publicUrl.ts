/**
 * This server's public origin, for the webhook URL to give Crystal. Crystal calls webhooks from the internet, so they
 * need a public HTTPS URL; locally that's usually a tunnel.
 *
 * 1. PUBLIC_URL in .env, if set (e.g. a named tunnel or a deployed server).
 * 2. A cloudflared quick tunnel, unless DETECT_TUNNEL is off (it's off by default with NODE_ENV=production: a hosted
 *    server has no tunnel, and shouldn't probe local ports). For a quick tunnel
 *    (`cloudflared tunnel --url http://localhost:5191`), cloudflared serves its metrics on 127.0.0.1:20241 (or the next
 *    free port up to 20245), and /quicktunnel there answers {"hostname": "…trycloudflare.com"}. That only shows a
 *    tunnel is running, not where it points: check that its --url is this server's port.
 */

export type PublicUrl = { url: string, source: 'env' | 'cloudflared' }

const CLOUDFLARED_METRICS_PORTS = [20241, 20242, 20243, 20244, 20245]
/** The page asks every few seconds; asking cloudflared that often isn't needed */
const CACHE_MS = 10_000

let cached: { at: number, value: PublicUrl | undefined } | undefined

export async function findPublicUrl(configured: string | undefined, detectTunnel: boolean, now = Date.now()): Promise<PublicUrl | undefined> {
    if (configured) return { url: configured.replace(/\/$/, ''), source: 'env' }
    if (!detectTunnel) return undefined
    if (cached && now - cached.at < CACHE_MS) return cached.value
    const hostname = await cloudflaredQuickTunnelHostname()
    cached = { at: now, value: hostname ? { url: `https://${hostname}`, source: 'cloudflared' } : undefined }
    return cached.value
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

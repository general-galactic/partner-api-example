import { readFileSync, writeFileSync } from 'node:fs'
import { CRYSTAL_API_VERSION } from '../server/crystal/version.js'

/**
 * Saves the OpenAPI spec of the Partner API version this example is written for (CRYSTAL_API_VERSION in
 * server/crystal/version.ts) to openapi/partner-api.json. Then run `npm run api:types`.
 *
 *   npm run api:spec                    from the developer docs
 *   npm run api:spec -- --from <url>    from a spec's URL (ending in .json), or a Partner API that serves its
 *                                       documentation (/documentation/versions/<version>/json)
 *   npm run api:spec -- --from <file>   from a spec file
 */
const DEVELOPER_DOCS_SPECS = 'https://developer.crystalwatermonitor.com/openapi'

const args = process.argv.slice(2)
const fromIndex = args.indexOf('--from')
const from = fromIndex >= 0 ? args[fromIndex + 1] : `${DEVELOPER_DOCS_SPECS}/partner-api.${CRYSTAL_API_VERSION}.json`
if (from === undefined) {
    console.error('Usage: npm run api:spec [-- --from <url or file>]')
    process.exit(1)
}

const spec = /^https?:\/\//.test(from) ? await download(specUrl(from)) : JSON.parse(readFileSync(from, 'utf8')) as unknown

const versions = crystalVersions(spec)
if (!versions.includes(CRYSTAL_API_VERSION)) {
    console.error(`That spec isn't for Partner API version ${CRYSTAL_API_VERSION} (it has ${versions.join(', ') || 'no versions'}). Nothing saved.`)
    process.exit(1)
}
writeFileSync('openapi/partner-api.json', `${JSON.stringify(spec, null, 2)}\n`)
console.log(`Saved openapi/partner-api.json (version ${CRYSTAL_API_VERSION}) from ${from}. Now run npm run api:types.`)

/** A spec's URL as given, or a Partner API's spec for CRYSTAL_API_VERSION */
function specUrl(url: string): string {
    if (new URL(url).pathname.endsWith('.json')) return url
    return `${url.replace(/\/$/, '')}/documentation/versions/${CRYSTAL_API_VERSION}/json`
}

async function download(url: string): Promise<unknown> {
    const response = await fetch(url)
    if (!response.ok) {
        console.error(`GET ${url} returned ${response.status}`)
        process.exit(1)
    }
    return response.json()
}

/** The versions a spec is for: its operations' Crystal-Version header. That header's default is the spec's version. */
function crystalVersions(spec: unknown): string[] {
    type Operation = { parameters?: { in?: string, name?: string, schema?: { enum?: string[], default?: string } }[] }
    const paths = (spec as { paths?: Record<string, Record<string, Operation>> }).paths ?? {}
    for (const item of Object.values(paths)) {
        for (const operation of Object.values(item)) {
            const header = operation.parameters?.find(p => p.in === 'header' && p.name?.toLowerCase() === 'crystal-version')
            if (header?.schema?.default) return [header.schema.default]
        }
    }
    return []
}

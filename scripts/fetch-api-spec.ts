import { writeFileSync } from 'node:fs'

/**
 * Saves the Partner API's OpenAPI spec to openapi/partner-api.json, from CRYSTAL_API_URL (.env). Only works against a
 * Partner API that serves its documentation (/documentation/json). Then run `npm run api:types`.
 */
const base = (process.env.CRYSTAL_API_URL ?? '').replace(/\/$/, '')
if (base === '') {
    console.error('Set CRYSTAL_API_URL in .env')
    process.exit(1)
}

const url = `${base}/documentation/json`
const response = await fetch(url)
if (!response.ok) {
    console.error(`GET ${url} returned ${response.status}. Is the Partner API serving its documentation?`)
    process.exit(1)
}
const spec = await response.json() as unknown
writeFileSync('openapi/partner-api.json', `${JSON.stringify(spec, null, 2)}\n`)
console.log(`Saved openapi/partner-api.json from ${url}`)

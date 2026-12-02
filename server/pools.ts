import { randomBytes } from 'node:crypto'
import express from 'express'
import type { ApiExchange, PoolResult, PoolsStatus, PoolStatusResult } from './api-types.js'
import type { Database, Pool } from './db/Database.js'
import type { LinkedVesselResult, LinkVesselResult } from './partner-api.js'
import { handle, RequestError, type CrystalCaller } from './session.js'

/**
 * Your pools, and linking them to Crystal pools. This is what a real integration does on its server:
 * - Link: PUT /v1/vessels/:publicVesselId/externalId with your pool's ID and name, then remember the link.
 * - Status: GET /v1/vessels/linked/:externalId, by your own ID.
 * - Unlink: DELETE /v1/vessels/linked/:externalId, then forget the link.
 *
 * Each answer includes the Partner API calls it made (`exchanges`), so the example's page can show them.
 */
export function poolRoutes(db: Database, caller: CrystalCaller): express.Router {
    const router = express.Router()
    router.use(express.json())

    router.get('/', handle(async (req, res) => {
        const status: PoolsStatus = { database: db.kind, linkId: req.session.connection?.linkId, pools: await db.listPools() }
        res.json(status)
    }))

    router.post('/', handle(async (req, res) => {
        const name = (req.body as { name?: unknown } | undefined)?.name
        if (typeof name !== 'string' || name.trim() === '' || name.trim().length > 255) throw new RequestError(400, 'Give the pool a name (up to 255 characters)')
        const pool = await db.createPool({ id: `pool-${randomBytes(4).toString('hex')}`, name: name.trim(), createdAt: new Date().toISOString() })
        res.status(201).json(pool)
    }))

    router.delete('/:poolId', handle(async (req, res) => {
        const pool = await requirePool(req)
        if (pool.crystal) throw new RequestError(409, 'Unlink the pool from Crystal first')
        await db.deletePool(pool.id)
        res.status(204).end()
    }))

    /** Links the pool to a Crystal pool found by a search or a QR scan */
    router.post('/:poolId/link', handle(async (req, res) => {
        const pool = await requirePool(req)
        const connection = caller.connection(req)
        const publicVesselId = (req.body as { publicVesselId?: unknown } | undefined)?.publicVesselId
        if (typeof publicVesselId !== 'string' || publicVesselId === '') throw new RequestError(400, 'publicVesselId is required')
        if (pool.crystal) throw new RequestError(409, `${pool.name} is already linked to ${pool.crystal.name}. Unlink it first.`)

        const exchange = await caller.call(req, 'linkVessel', { publicVesselId, externalId: pool.id, externalName: pool.name })
        const answer = crystalAnswer<LinkVesselResult>(exchange)
        if ('error' in answer) return void res.json({ pool, error: answer.error, exchanges: [exchange] } satisfies PoolResult)

        // Remember the link only once Crystal has it
        const linked = await db.setPoolLink(pool.id, {
            linkId: connection.linkId,
            publicVesselId: answer.body.vessel.publicVesselId,
            name: answer.body.vessel.name,
            linkedAt: new Date().toISOString(),
        })
        res.json({ pool: linked, exchanges: [exchange] } satisfies PoolResult)
    }))

    router.delete('/:poolId/link', handle(async (req, res) => {
        const pool = await requirePool(req)
        if (!pool.crystal) return void res.json({ pool, exchanges: [] } satisfies PoolResult)

        const exchanges: ApiExchange[] = []
        // A pool linked through another Crystal link (one that was disconnected) can't be unlinked with this link's
        // tokens: Crystal already stopped sharing it, so only forget it here
        if (pool.crystal.linkId === req.session.connection?.linkId) {
            const exchange = await caller.call(req, 'unlinkVessel', { externalId: pool.id })
            exchanges.push(exchange)
            const answer = crystalAnswer(exchange)
            // 404: Crystal has no such link anymore, which is what we want
            if ('error' in answer && exchange.response?.status !== 404) return void res.json({ pool, error: answer.error, exchanges } satisfies PoolResult)
        }
        res.json({ pool: await db.setPoolLink(pool.id, null), exchanges } satisfies PoolResult)
    }))

    /** The linked Crystal pool's water status and latest readings */
    router.get('/:poolId/status', handle(async (req, res) => {
        const pool = await requirePool(req)
        if (!pool.crystal) throw new RequestError(409, 'Link the pool to a Crystal pool first')
        if (pool.crystal.linkId !== caller.connection(req).linkId) {
            throw new RequestError(409, 'The pool was linked through a Crystal account that isn\'t connected anymore. Unlink it and link it again.')
        }

        const exchange = await caller.call(req, 'getLinkedVessel', { externalId: pool.id })
        const answer = crystalAnswer<LinkedVesselResult>(exchange)
        if ('error' in answer) {
            if (exchange.response?.status === 404) {
                // Crystal no longer has the link (the owner removed it, or the pool's share ended): forget it too
                const unlinked = await db.setPoolLink(pool.id, null)
                return void res.json({ pool: unlinked!, error: 'Crystal no longer has this pool linked, so it was unlinked here too.', exchanges: [exchange] } satisfies PoolStatusResult)
            }
            return void res.json({ pool, error: answer.error, exchanges: [exchange] } satisfies PoolStatusResult)
        }
        res.json({ pool, vessel: answer.body.vessel, readings: answer.body.readings, exchanges: [exchange] } satisfies PoolStatusResult)
    }))

    async function requirePool(req: express.Request): Promise<Pool> {
        const pool = await db.getPool(String(req.params.poolId))
        if (!pool) throw new RequestError(404, 'No such pool')
        return pool
    }

    return router
}

/** Crystal's parsed body on 2xx, or its error message */
function crystalAnswer<T = unknown>(exchange: ApiExchange): { body: T } | { error: string } {
    const { response } = exchange
    if (!response) return { error: `Crystal didn't answer: ${exchange.error}` }
    let body: unknown
    try {
        body = response.body === '' ? undefined : JSON.parse(response.body)
    } catch {
        body = undefined
    }
    if (response.status >= 300) {
        const message = (body as { error?: { message?: unknown } } | undefined)?.error?.message
        return { error: typeof message === 'string' ? message : `Crystal answered ${response.status}` }
    }
    return { body: body as T }
}

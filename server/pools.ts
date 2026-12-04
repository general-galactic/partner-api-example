import { randomBytes } from 'node:crypto'
import express from 'express'
import type { ApiExchange, PoolResult, PoolsStatus, PoolStatusResult } from './api-types.js'
import { CrystalApiError } from './crystal/errors.js'
import type { LinkedAccounts } from './crystal/linkedAccounts.js'
import type { Database, Pool } from './db/Database.js'
import { handle, RequestError } from './http.js'

/**
 * Your pools, and linking them to Crystal pools. This is what a real integration does on its server:
 * - Link: api.linkVessel() (PUT /v1/vessels/:publicVesselId/externalId) with your pool's ID and name, then remember it.
 * - Status: api.getLinkedVessel() (GET /v1/vessels/linked/:externalId), by your own ID.
 * - Unlink: api.unlinkVessel() (DELETE /v1/vessels/linked/:externalId), then forget the link.
 *
 * Each answer includes the Partner API calls it made (`exchanges`), so the example's page can show them.
 */
export function poolRoutes(db: Database, linkedAccounts: LinkedAccounts): express.Router {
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
        const connection = linkedAccounts.connection(req)
        const publicVesselId = (req.body as { publicVesselId?: unknown } | undefined)?.publicVesselId
        if (typeof publicVesselId !== 'string' || publicVesselId === '') throw new RequestError(400, 'publicVesselId is required')
        if (pool.crystal) throw new RequestError(409, `${pool.name} is already linked to ${pool.crystal.name}. Unlink it first.`)

        const exchanges: ApiExchange[] = []
        try {
            const { vessel } = await linkedAccounts.withApi(req,
                api => api.linkVessel(publicVesselId, { externalId: pool.id, externalName: pool.name }),
                exchange => exchanges.push(exchange))

            // Remember the link only once Crystal has it
            const linked = await db.setPoolLink(pool.id, {
                linkId: connection.linkId,
                publicVesselId: vessel.publicVesselId,
                name: vessel.name,
                linkedAt: new Date().toISOString(),
            })
            res.json({ pool: linked, exchanges } satisfies PoolResult)
        } catch (e) {
            if (!(e instanceof CrystalApiError)) throw e
            res.json({ pool, error: e.message, exchanges } satisfies PoolResult)
        }
    }))

    router.delete('/:poolId/link', handle(async (req, res) => {
        const pool = await requirePool(req)
        if (!pool.crystal) return void res.json({ pool, exchanges: [] } satisfies PoolResult)

        const exchanges: ApiExchange[] = []
        // A pool linked through another Crystal link (one that was disconnected) can't be unlinked with this link's
        // tokens: Crystal already stopped sharing it, so only forget it here
        if (pool.crystal.linkId === req.session.connection?.linkId) {
            try {
                await linkedAccounts.withApi(req, api => api.unlinkVessel(pool.id), exchange => exchanges.push(exchange))
            } catch (e) {
                if (!(e instanceof CrystalApiError)) throw e
                // not_found: Crystal has no such link anymore, which is what we want. Any other error (including a 404
                // without that code, from a Partner API that doesn't have this route) keeps the link.
                if (e.code !== 'not_found') return void res.json({ pool, error: e.message, exchanges } satisfies PoolResult)
            }
        }
        res.json({ pool: await db.setPoolLink(pool.id, null), exchanges } satisfies PoolResult)
    }))

    /** The linked Crystal pool's water status and latest readings */
    router.get('/:poolId/status', handle(async (req, res) => {
        const pool = await requirePool(req)
        if (!pool.crystal) throw new RequestError(409, 'Link the pool to a Crystal pool first')
        if (pool.crystal.linkId !== linkedAccounts.connection(req).linkId) {
            throw new RequestError(409, 'The pool was linked through a Crystal account that isn\'t connected anymore. Unlink it and link it again.')
        }

        const exchanges: ApiExchange[] = []
        try {
            const { vessel, readings } = await linkedAccounts.withApi(req, api => api.getLinkedVessel(pool.id), exchange => exchanges.push(exchange))
            res.json({ pool, vessel, readings, exchanges } satisfies PoolStatusResult)
        } catch (e) {
            if (!(e instanceof CrystalApiError)) throw e
            if (e.code === 'not_found') {
                // Crystal no longer has the link (the owner removed it, or the pool's share ended): forget it too
                const unlinked = await db.setPoolLink(pool.id, null)
                return void res.json({ pool: unlinked!, error: 'Crystal no longer has this pool linked, so it was unlinked here too.', exchanges } satisfies PoolStatusResult)
            }
            res.json({ pool, error: e.message, exchanges } satisfies PoolStatusResult)
        }
    }))

    async function requirePool(req: express.Request): Promise<Pool> {
        const pool = await db.getPool(String(req.params.poolId))
        if (!pool) throw new RequestError(404, 'No such pool')
        return pool
    }

    return router
}

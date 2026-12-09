import { randomBytes } from 'node:crypto'
import express from 'express'
import type { PoolsStatus } from '../api-types.js'
import type { Database } from '../db/Database.js'
import { handle, RequestError } from '../http.js'

/**
 * Example only: this app's own pools, standing in for whatever your app already has (pools, sites, customers). List,
 * add and delete; nothing here talks to Crystal. Linking them to Crystal pools is in server/crystal/vesselLinks.ts.
 */
export function examplePoolRoutes(db: Database): express.Router {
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
        const pool = await db.getPool(String(req.params.poolId))
        if (!pool) throw new RequestError(404, 'No such pool')
        if (pool.crystal) throw new RequestError(409, 'Unlink the pool from Crystal first')
        await db.deletePool(pool.id)
        res.status(204).end()
    }))

    return router
}

import express from 'express'
import type { Database, Pool } from '../db/Database.js'
import { handle, RequestError } from '../http.js'
import { CrystalApiError } from './errors.js'
import type { LinkedAccounts } from './linkedAccounts.js'
import type { PartnerReadings, PartnerVessel } from './types.js'

/** Linking or unlinking a pool. `error` is Crystal's reason when it refused; the pool is then unchanged. */
export type VesselLinkResponse = {
    pool?: Pool
    error?: string
}

/** A linked pool's Crystal pool and latest readings (GET /v1/vessels/linked/:externalId) */
export type VesselStatusResponse = {
    pool: Pool
    vessel?: PartnerVessel
    readings?: PartnerReadings
    error?: string
}

/**
 * Linking your pools to Crystal pools, mounted under /api/pools. This is what a real integration does on its server:
 * - Link: api.linkVessel() (PUT /v1/vessels/:publicVesselId/externalId) with your pool's ID and name, then remember it.
 * - Status: api.getLinkedVessel() (GET /v1/vessels/linked/:externalId), by your own ID.
 * - Unlink: api.unlinkVessel() (DELETE /v1/vessels/linked/:externalId), then forget the link.
 *
 * The user finds the Crystal pool (its publicVesselId) first, with api.searchVessels() or api.searchVesselByQR().
 */
export function vesselLinkRoutes(db: Database, linkedAccounts: LinkedAccounts): express.Router {
    const router = express.Router()
    router.use(express.json())

    /** Links the pool to a Crystal pool found by a search or a QR scan */
    router.post('/:poolId/link', handle(async (req, res) => {
        const pool = await requirePool(req)
        const connection = linkedAccounts.connection(req)
        const publicVesselId = (req.body as { publicVesselId?: unknown } | undefined)?.publicVesselId
        if (typeof publicVesselId !== 'string' || publicVesselId === '') throw new RequestError(400, 'publicVesselId is required')
        if (pool.crystal) throw new RequestError(409, `${pool.name} is already linked to ${pool.crystal.name}. Unlink it first.`)

        try {
            const { vessel } = await linkedAccounts.withApi(req, api => api.linkVessel(publicVesselId, { externalId: pool.id, externalName: pool.name }))
            // Remember the link only once Crystal has it
            const linked = await db.setPoolLink(pool.id, {
                linkId: connection.linkId,
                publicVesselId: vessel.publicVesselId,
                name: vessel.name,
                linkedAt: new Date().toISOString(),
            })
            res.json({ pool: linked } satisfies VesselLinkResponse)
        } catch (e) {
            if (!(e instanceof CrystalApiError)) throw e
            res.json({ pool, error: e.message } satisfies VesselLinkResponse)
        }
    }))

    router.delete('/:poolId/link', handle(async (req, res) => {
        const pool = await requirePool(req)
        if (!pool.crystal) return void res.json({ pool } satisfies VesselLinkResponse)

        // A pool linked through another Crystal link (one that was disconnected) can't be unlinked with this link's
        // tokens: Crystal already stopped sharing it, so only forget it here
        if (pool.crystal.linkId === req.session.connection?.linkId) {
            try {
                await linkedAccounts.withApi(req, api => api.unlinkVessel(pool.id))
            } catch (e) {
                if (!(e instanceof CrystalApiError)) throw e
                // not_found: Crystal has no such link anymore, which is what we want. Any other error (including a 404
                // without that code, from a Partner API that doesn't have this route) keeps the link.
                if (e.code !== 'not_found') return void res.json({ pool, error: e.message } satisfies VesselLinkResponse)
            }
        }
        res.json({ pool: await db.setPoolLink(pool.id, null) } satisfies VesselLinkResponse)
    }))

    /** The linked Crystal pool's water status and latest readings */
    router.get('/:poolId/status', handle(async (req, res) => {
        const pool = await requirePool(req)
        if (!pool.crystal) throw new RequestError(409, 'Link the pool to a Crystal pool first')
        if (pool.crystal.linkId !== linkedAccounts.connection(req).linkId) {
            throw new RequestError(409, 'The pool was linked through a Crystal account that isn\'t connected anymore. Unlink it and link it again.')
        }

        try {
            const { vessel, readings } = await linkedAccounts.withApi(req, api => api.getLinkedVessel(pool.id))
            res.json({ pool, vessel, readings } satisfies VesselStatusResponse)
        } catch (e) {
            if (!(e instanceof CrystalApiError)) throw e
            if (e.code === 'not_found') {
                // Crystal no longer has the link (the owner removed it, or the pool's share ended): forget it too
                const unlinked = await db.setPoolLink(pool.id, null)
                return void res.json({ pool: unlinked!, error: 'Crystal no longer has this pool linked, so it was unlinked here too.' } satisfies VesselStatusResponse)
            }
            res.json({ pool, error: e.message } satisfies VesselStatusResponse)
        }
    }))

    async function requirePool(req: express.Request): Promise<Pool> {
        const pool = await db.getPool(String(req.params.poolId))
        if (!pool) throw new RequestError(404, 'No such pool')
        return pool
    }

    return router
}

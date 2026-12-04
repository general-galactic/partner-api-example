import type express from 'express'

/** Something the browser asked for that can't be done. `status` is the HTTP status to answer with. */
export class RequestError extends Error {
    constructor(readonly status: number, message: string) {
        super(message)
    }
}

/** Express route handler that answers RequestError with its status and { error } */
export function handle(route: (req: express.Request, res: express.Response) => Promise<void>): express.RequestHandler {
    return (req, res, next) => {
        route(req, res).catch((e: unknown) => {
            if (e instanceof RequestError) {
                res.status(e.status).json({ error: e.message })
                return
            }
            next(e)
        })
    }
}

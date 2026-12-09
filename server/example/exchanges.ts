import type express from 'express'
import type { ApiExchange } from '../crystal/partnerApi.js'

/**
 * Example only: the Partner API calls made while answering each request to this server, so the example's page can
 * show them. LinkedAccounts reports each one (its `onExchange`). A real integration might log them instead.
 */
export class ExchangeRecorder {
    private readonly byRequest = new WeakMap<express.Request, ApiExchange[]>()

    record(req: express.Request, exchange: ApiExchange): void {
        const exchanges = this.byRequest.get(req)
        if (exchanges) exchanges.push(exchange)
        else this.byRequest.set(req, [exchange])
    }

    /** The calls made so far for this request, oldest first */
    recorded(req: express.Request): ApiExchange[] {
        return this.byRequest.get(req) ?? []
    }

    /** Middleware: adds `exchanges` to the JSON object answers of the routes after it */
    attachToResponses(): express.RequestHandler {
        return (req, res, next) => {
            const json = res.json.bind(res)
            res.json = (body: unknown) => json(isPlainObject(body) ? { ...body, exchanges: this.recorded(req) } : body)
            next()
        }
    }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

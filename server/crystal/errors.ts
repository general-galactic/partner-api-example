/**
 * An error answer from Crystal. `code` is what to act on:
 * - OAuth endpoints: `invalid_grant` (the code or refresh token is no good: link again), `invalid_client`, …
 * - API calls: `invalid_token` (refresh the access token and retry), `reauth_required` (the account owner has to link
 *   again), `insufficient_scope`, `not_found`, `conflict`, …
 * `status` is 0 when Crystal didn't answer at all (a network error).
 */
export class CrystalApiError extends Error {
    constructor(readonly status: number, readonly code: string, message: string) {
        super(message)
    }
}

/**
 * The OAuth endpoints answer with the OAuth error shape ({ error: "invalid_grant", error_description }), and the rest of
 * the API with Crystal's ({ error: { code, message } }).
 */
export function errorFromResponse(status: number, body: unknown, fallback: string): CrystalApiError {
    const error = (body as { error?: unknown, error_description?: unknown } | undefined)?.error
    if (typeof error === 'string') {
        const description = (body as { error_description?: unknown }).error_description
        return new CrystalApiError(status, error, typeof description === 'string' ? description : fallback)
    }
    if (typeof error === 'object' && error !== null) {
        const { code, message } = error as { code?: unknown, message?: unknown }
        return new CrystalApiError(status, typeof code === 'string' ? code : 'http_error', typeof message === 'string' ? message : fallback)
    }
    return new CrystalApiError(status, 'http_error', fallback)
}

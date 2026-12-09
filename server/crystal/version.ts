/**
 * The Partner API version this code is written for. openapi/partner-api.json is this version's spec, and the types in
 * server/crystal/generated/ come from it.
 *
 * PartnerApi sends it as the Crystal-Version header on every call, so Crystal answers in this version whatever version
 * your app is pinned to, and the answers match the types. (Webhooks have no header: they come in your pinned version.)
 *
 * To move to a newer version: read the changelog between the two, change this, run `npm run api:spec` and
 * `npm run api:types`, and fix what `npm run typecheck` finds. Then ask Crystal to move your pin, for the webhooks.
 * See https://developer.crystalwatermonitor.com/partner-api/versioning
 */
export const CRYSTAL_API_VERSION = '2026-12-04'

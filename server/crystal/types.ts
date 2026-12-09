/**
 * Partner API types, from its OpenAPI spec. Don't write these by hand:
 * - openapi/partner-api.json is the spec. `npm run api:spec` refreshes it from CRYSTAL_API_URL.
 * - server/crystal/generated/partner-api.ts is generated from it with `npm run api:types`. Don't edit it.
 * This file only gives the generated types short names.
 */
import type { components, operations, paths } from './generated/partner-api.js'

export type { paths }

type Schemas = components['schemas']

export type PartnerVessel = Schemas['PartnerVesselV1']
export type PartnerReading = Schemas['PartnerReadingV1']
export type PartnerReadings = Schemas['PartnerReadingsV1']
export type PartnerApiError = Schemas['PartnerApiErrorV1']
export type OAuthError = Schemas['OAuthErrorV1']

/** An operation's 200 JSON body */
export type OkBody<Operation extends keyof operations> = operations[Operation] extends { responses: { 200: { content: { 'application/json': infer Body } } } } ? Body : never

/** An operation's JSON request body */
export type RequestBody<Operation extends keyof operations> = operations[Operation] extends { requestBody: { content: { 'application/json': infer Body } } } ? Body : never

export type TokenResponse = OkBody<'tokenV1'>
export type LinkInfo = OkBody<'getLinkV1'>
/** The linked Crystal account, from GET /v1/oauth/link */
export type LinkedAccount = LinkInfo['account']
export type VesselSearchResult = OkBody<'postVesselsSearchV1'>
export type VesselQRSearchResult = OkBody<'postVesselsSearchQRV1'>
export type LinkVesselResult = OkBody<'putVesselExternalIdV1'>
export type LinkedVesselResult = OkBody<'getLinkedVesselV1'>

/** A Partner API path, as the spec writes it: /v1/vessels/{publicVesselId}/externalId */
export type PartnerApiPath = keyof paths

import type express from 'express'
import { requestedScopes } from '../crystal/scopes.js'

/**
 * Example only: the scopes the page lets you pick before linking, to try the Partner API with more or fewer of them.
 * Shared by the server (which only passes these on) and the page.
 *
 * A real integration asks for a fixed set, only what it uses (requestedScopes in server/crystal/scopes.ts).
 */
export const scopeChoices = [
    { id: 'vessels:read', label: 'View pools', description: 'The account name and its pools: names, water status, readings and actions' },
    { id: 'actions:write', label: 'Update actions', description: 'Complete and snooze actions' },
    { id: 'chemicals:write', label: 'Manage chemicals', description: 'Read and change the chemicals set up for each pool' },
    { id: 'water-reports:write', label: 'Add water reports', description: 'Add test results to pools' },
] as const

export type ScopeChoice = (typeof scopeChoices)[number]['id']

export const defaultScopeChoices: readonly string[] = requestedScopes

/** The known scopes in a space-separated `scope` query value, in the list's order. Unknown names are dropped. */
export function parseScopeChoices(value: unknown): string[] {
    const asked = new Set(typeof value === 'string' ? value.split(/\s+/) : [])
    return scopeChoices.filter(s => asked.has(s.id)).map(s => s.id)
}

/** The scopes ticked on the page, sent to GET /api/crystal/connect as ?scope= (space-separated) */
export function scopesFromQuery(req: express.Request): readonly string[] {
    return req.query.scope === undefined ? defaultScopeChoices : parseScopeChoices(req.query.scope)
}

/**
 * Scopes this example asks for when linking. Ask only for what your integration uses: the account owner sees each one
 * on Crystal's consent page. (In its own file so the page can show them too.)
 */
export const requestedScopes: readonly string[] = ['vessels:read', 'actions:write']

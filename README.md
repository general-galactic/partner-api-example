# Crystal Partner API example

A small example partner app that links a [Crystal](https://crystalwatermonitor.com) account with OAuth 2.0 and PKCE, then calls the Crystal Partner API with the account owner's permission.

It's a Vue 3 app with a small Express server. The server matters: it holds your client secret, the PKCE verifier and state, and the tokens. None of them ever reach the browser.

> The Partner API is still being built. Today the example covers linking up to the moment Crystal returns the authorization code. The token exchange and the API calls are written to the planned API, and turn on as Crystal ships them.

## How linking works

```
Browser            This app's server                    Crystal
   |  click "Link"        |                                 |
   |--------------------->| make state + PKCE verifier,     |
   |                      | keep them in the user's session |
   |<---------------------| 302 to /v1/oauth/authorize      |
   |---------------------------------------------------------->| log in, pick an account, approve
   |<----------------------------------------------------------| 302 to your redirect URI ?code&state
   |--------------------->| check state (same session,      |
   |                      | unused, < 10 min), then         |
   |                      | POST /v1/oauth/token ---------->| code + verifier + client secret
   |                      |<--------------------------------| access token, refresh token, link_id
   |                      | GET /v1/oauth/link ------------>| "Connected to Joe's Pools"
   |<---------------------| 302 back to the app             |
```

The code is in [`server/index.ts`](server/index.ts) (routes), [`server/authorization.ts`](server/authorization.ts) (state and PKCE) and [`server/crystal.ts`](server/crystal.ts) (calls to Crystal).

## Running it

You need Node 24 and a Crystal client ID and secret whose registered redirect URI is `http://localhost:5190/api/crystal/callback`.

```sh
npm install
cp .env.example .env   # then fill in CRYSTAL_CLIENT_ID, CRYSTAL_CLIENT_SECRET and SESSION_SECRET
npm run dev            # the app on http://localhost:5190, its server on 5191
```

Open http://localhost:5190 and click **Link Crystal account**.

If you work on Crystal itself: with crystal-api checked out next to this repo, `npm run oauth:test-partner -- setup --example` in `crystal-api/crystal-partner-api/server` registers this app with your local Partner API and writes `.env` for you.

| Script | |
| --- | --- |
| `npm run dev` | The Vue app (Vite, port 5190) and the server (port 5191). Vite forwards `/api` to the server, so the browser only ever talks to one origin. |
| `npm test` | Unit tests (Vitest) |
| `npm run typecheck` | `vue-tsc` |
| `npm run build` | Type check, then build the Vue app into `dist/` |

## What a real integration should do differently

This example keeps things in memory so it's easy to read. In production:

- **Store tokens in your database,** per (your user, `link_id`), not in a session. A user can link more than one Crystal account, and background jobs need the tokens.
- **Refresh tokens rotate.** Every refresh returns a new refresh token, and the old one stops working. Save the new one before you use the new access token. Refresh from one place, under a lock shared by all your servers, so two refreshes never race.
- **Keep state unguessable, single use, short lived and tied to the user's session.** Never put account IDs or anything meaningful in it. Otherwise someone can attach their Crystal account to your user's account.
- **Use a real session store** (Redis, your database), not express-session's default MemoryStore.
- **Only ask for the scopes you use.**
- **Handle `reauth_required`.** If a link needs re-approval, mark it disconnected and ask the user to link again. Don't retry automatically.

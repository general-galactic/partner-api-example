# Crystal Partner API example

A small example partner app that links a [Crystal](https://crystalwatermonitor.com) account with OAuth 2.0 and PKCE, then calls the Crystal Partner API with the account owner's permission.

It's a Vue 3 app with a small Express server. The server matters: it holds your client secret, the PKCE verifier and state, and the tokens. None of them ever reach the browser.

New to the Partner API? Start with the [developer docs](https://developer.crystalwatermonitor.com/partner-api/): the [quickstart](https://developer.crystalwatermonitor.com/partner-api/quickstart) says how to get your client ID and secret and gives the Partner API URL to put in `.env`, and the guides cover each step this example takes.

## Where's the code for…

The Crystal integration, the part every partner writes, is all in [`server/crystal/`](server/crystal/): the OAuth calls, the routes that link an account, the Partner API client, linking your pools to Crystal pools, and receiving webhooks. [`server/example/`](server/example/) is only for the example's page (settings typed into the page, stand-in pools, the API calls tab, the webhook list and its test responses), so a real integration has nothing like it. [`server/db/`](server/db/) stands in for your database.

| To… | Look at |
| --- | --- |
| Send the user to Crystal to link their account (state + PKCE) | `startAuthorization()`, `CrystalOAuth.authorizeUrl()` in [`server/crystal/oauth.ts`](server/crystal/oauth.ts); the `/api/crystal/connect` route in [`server/crystal/linking.ts`](server/crystal/linking.ts) |
| Handle the redirect back and get tokens | `checkState()`, `CrystalOAuth.exchangeCode()`; the `/api/crystal/callback` route in [`server/crystal/linking.ts`](server/crystal/linking.ts) |
| Keep the access token fresh, and retry on `invalid_token` | `LinkedAccounts.withApi()` in [`server/crystal/linkedAccounts.ts`](server/crystal/linkedAccounts.ts) |
| Call the Partner API | `PartnerApi` in [`server/crystal/partnerApi.ts`](server/crystal/partnerApi.ts): one method per endpoint |
| Map a Crystal pool to yours, read it, unmap it | [`server/crystal/vesselLinks.ts`](server/crystal/vesselLinks.ts) |
| Disconnect (revoke) | `CrystalOAuth.revoke()`; the `/api/crystal/disconnect` route in [`server/crystal/linking.ts`](server/crystal/linking.ts) |
| Verify webhooks and skip duplicates | `WebhookReceiver` in [`server/crystal/webhooks.ts`](server/crystal/webhooks.ts) |
| Act on each webhook event (`vessel.unlinked`, `partner.revoked`, …) | `handleWebhookEvent()` in [`server/crystal/webhookEvents.ts`](server/crystal/webhookEvents.ts) |
| Handle Crystal's error codes | `CrystalApiError` in [`server/crystal/errors.ts`](server/crystal/errors.ts) |

Crystal calls a pool a **vessel**, so the API's paths and fields say `vessel`. Your ID for a pool is its `externalId`, and Crystal's is its `publicVesselId`.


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

The routes are in [`server/crystal/linking.ts`](server/crystal/linking.ts), and the OAuth calls, state and PKCE in [`server/crystal/oauth.ts`](server/crystal/oauth.ts).

## Running it

You need Node 24 and a Crystal client ID and secret whose registered redirect URI is `http://localhost:5190/api/crystal/callback`.

```sh
npm install
cp .env.example .env   # then set CRYSTAL_API_URL, CRYSTAL_CLIENT_ID, CRYSTAL_CLIENT_SECRET and SESSION_SECRET
npm run dev            # the app on http://localhost:5190, its server on 5191
```

To use another env file, e.g. one for a second Crystal app, set `ENV_FILE`: `ENV_FILE=.env.staging npm run dev`. Variables already set in your shell win over the file.

Open http://localhost:5190. The **Crystal** card shows the redirect URI and webhook URL to enter for your app in Crystal, and the Partner API, client ID and webhook key the server is using (only the secrets' last 4 characters). Click **Link Crystal account**. With `DATABASE=sqlite` or `postgres` in `.env`, your session (and so the linked account) survives a restart; with the default `memory`, link again after one.

| Script | |
| --- | --- |
| `npm run dev` | The Vue app (Vite, port 5190) and the server (port 5191). Vite forwards `/api` to the server, so the browser only ever talks to one origin. |
| `npm test` | Unit tests (Vitest) |
| `npm run typecheck` | `vue-tsc` |
| `npm run build` | Type check, then build the Vue app into `dist/` |
| `npm run api:spec` | Save the OpenAPI spec of the Partner API version this example is written for to `openapi/partner-api.json`, from the developer docs. `-- --from <url or file>` takes it from somewhere else |
| `npm run api:types` | Generate `server/crystal/generated/partner-api.ts` from the spec |

## Calling the API

There are two ways to try the API once an account is linked.

**Your pools** works the way an integration would:

1. **Add a pool.** It's yours, stored in this app's database with your ID (e.g. `pool-3f9a0c2e`) and name.
2. **Link it.** Find the matching Crystal pool by searching by name or monitor ID, or by scanning the monitor's QR code with your camera, and pick it. This app's server sends your ID and name to Crystal with `PUT /v1/vessels/:publicVesselId/externalId`, which also turns on webhook events for the pool, and then remembers the link.
3. **Open a linked pool** to see its water status and latest readings, asked for by your own ID: `GET /v1/vessels/linked/:externalId`.

A `vessel.unlinked` or `partner.revoked` webhook, or disconnecting the Crystal account, makes the app forget the link. The server side is in [`server/crystal/vesselLinks.ts`](server/crystal/vesselLinks.ts) (your pools themselves, in this example, are in [`server/example/pools.ts`](server/example/pools.ts)), and the page in [`src/components/PoolsCard.vue`](src/components/PoolsCard.vue). The scanner (using [jsQR](https://github.com/cozmo/jsQR)) is in [`src/components/QrScanner.vue`](src/components/QrScanner.vue). Send the QR code's text to Crystal as is: Crystal reads several code formats, so don't parse it yourself. Browsers only allow the camera on `https://` pages and on `localhost`.

The **API calls** card can make each Partner API call: search the account's pools, map one to your own ID, read its status and water history, rename it and unmap it. The forms share their values, and a search fills in `publicVesselId` for the mapping call. Each call shows the request as sent (with the access token hidden) and Crystal's response.

The browser never sends the call to Crystal itself. It asks this app's server, which adds the access token, refreshing it first if it's about to expire. The tab's calls are listed in [`server/example/apiCalls.ts`](server/example/apiCalls.ts), and sent with `PartnerApi.send()`. The refresh is in `LinkedAccounts.withApi()` in [`server/crystal/linkedAccounts.ts`](server/crystal/linkedAccounts.ts).

### The example's database

The pools are kept by one of three implementations of [`server/db/Database.ts`](server/db/Database.ts), picked with `DATABASE` in `.env`:

| `DATABASE` | |
| --- | --- |
| `memory` (default) | Nothing to set up. Pools are gone when the server restarts. |
| `sqlite` | A file, `SQLITE_FILE` (default `data/example.sqlite`), with Node's built-in `node:sqlite`. |
| `postgres` | `DATABASE_URL`, with the [`pg`](https://www.npmjs.com/package/pg) package. |

Each one creates its table when the server starts. `npm test` runs the same tests against memory and SQLite, and against Postgres too when `TEST_DATABASE_URL` is set. Those tests drop the `pools` table in that database, so point it at a database made for them.

### Partner API types

The Partner API is [versioned by date](https://developer.crystalwatermonitor.com/partner-api/versioning). This example is written for one version, `CRYSTAL_API_VERSION` in [`server/crystal/version.ts`](server/crystal/version.ts), and `PartnerApi` sends it as the `Crystal-Version` header on every call. So Crystal answers in that version, whatever version your app is pinned to, and its answers match the types below. Webhooks come in your pinned version.

The Partner API's types come from that version's OpenAPI spec, not from hand-written copies. [`openapi/partner-api.json`](openapi/partner-api.json) is the spec, and [`server/crystal/generated/partner-api.ts`](server/crystal/generated/partner-api.ts) is generated from it by [openapi-typescript](https://openapi-ts.dev) (`npm run api:types`). Don't edit the generated file. [`server/crystal/types.ts`](server/crystal/types.ts) gives the types short names, e.g. `PartnerVessel` and `TokenResponse`.

The paths in [`server/example/apiCalls.ts`](server/example/apiCalls.ts) and the bodies in [`server/crystal/partnerApi.ts`](server/crystal/partnerApi.ts) are typed against the spec, so a path Crystal doesn't have fails `npm run typecheck`. To pick up additions to your version, or to move to a newer version (read the [changelog](https://developer.crystalwatermonitor.com/partner-api/changelog) and change `CRYSTAL_API_VERSION` first), run `npm run api:spec`, then `npm run api:types`, then `npm run typecheck`.

## Webhooks

Crystal can POST an event to your server when something changes, for example when a pool you mapped gets a new water status. The receiver is in [`server/crystal/webhooks.ts`](server/crystal/webhooks.ts), and its route and event handler are in [`server/crystal/webhookEvents.ts`](server/crystal/webhookEvents.ts).

Crystal follows the [Standard Webhooks](https://www.standardwebhooks.com) spec, so any Standard Webhooks library can verify its requests. This example uses the [`standardwebhooks`](https://www.npmjs.com/package/standardwebhooks) npm package. Every request has these headers:

| Header | |
| --- | --- |
| `webhook-id` | The event's ID. It's the same on every retry, so use it to skip duplicates. |
| `webhook-timestamp` | When it was sent (Unix seconds). Libraries reject requests more than 5 minutes old. |
| `webhook-signature` | `v1,<base64 HMAC-SHA256>`. While Crystal is rotating your key, it holds two signatures separated by a space, one for each key. Either one verifying is enough. |

Your receiver should:

- **Verify against the raw body.** The signature covers the exact bytes Crystal sent, so verify before parsing. Re-serialized JSON won't match.
- **Answer 2xx quickly.** Save the event or queue a job, and do the slow work afterwards. Crystal waits only a few seconds for an answer.
- **Expect retries.** Crystal retries anything other than a 2xx with growing delays: a 5xx, a timeout, even a redirect. So you can get one event more than once. Skip duplicates by `webhook-id`.
- **Answer 410 Gone only when you mean it.** It tells Crystal to stop sending events for that link until it's used again.
- **Accept event types you don't know** with a 2xx, and ignore them. Crystal may add new ones.

To check your receiver, ask Crystal to send a `webhook.test` event. It's signed like every other event, and isn't about a linked account.

### Trying it locally

Crystal needs a public HTTPS URL, so put a tunnel in front of the example's server. For example, with [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) or [ngrok](https://ngrok.com/docs/getting-started/):

```sh
cloudflared tunnel --url http://localhost:5191
# or
ngrok http 5191
```

1. Give Crystal `https://<your tunnel host>/api/webhooks/crystal` as your webhook URL. The **Crystal** card shows it, next to the redirect URI, with a Copy button: it finds a running ngrok tunnel to port 5191 (through the ngrok agent's local API on port 4040) or a cloudflared quick tunnel (through cloudflared's local metrics on port 20241) by itself. For another tunnel or a deployed server, set `PUBLIC_URL` in `.env`. Tunnel detection only makes sense locally: it's off when `NODE_ENV=production` (`npm start`), and `DETECT_TUNNEL=false` turns it off anywhere. Crystal gives you a signing key (`whsec_…`).
2. Set `CRYSTAL_WEBHOOK_SECRET` in `.env` to the key and restart the server. While you switch to a new key, set both, separated by a space.
3. Once an account is linked, the **Webhooks** tab shows each request: whether it verified, how many signatures it had, and its payload.

The card's **Answer with** menu sets how the receiver answers, so you can watch what Crystal does with each answer: a 500, a 410, a redirect, or an answer that comes too late. It's only for testing, so a real receiver has nothing like it: it's in [`server/example/webhookInspector.ts`](server/example/webhookInspector.ts), which runs before the real route.

## What a real integration should do differently

This example keeps things simple so it's easy to read. In production:

- **Store tokens in your database,** per (your user, `link_id`), not in a session. A user can link more than one Crystal account, and background jobs need the tokens.
- **Refresh tokens rotate.** Every refresh returns a new refresh token, and the old one stops working. Save the new one before you use the new access token. Refresh from one place, under a lock shared by all your servers, so two refreshes never race.
- **Keep state unguessable, single use, short lived and tied to the user's session.** Never put account IDs or anything meaningful in it. Otherwise someone can attach their Crystal account to your user's account.
- **Use a real session store** (Redis, your database), not express-session's default MemoryStore. The example's database store keeps sessions in plain text, tokens included: encrypt them, or keep tokens out of the session.
- **Keep your client secret and webhook secret in a secret manager,** loaded at startup, not in a `.env` file.
- **Only ask for the scopes you use,** and always the same ones (`requestedScopes` in [`server/crystal/scopes.ts`](server/crystal/scopes.ts)). The example lets you tick scopes before linking only to try the API with different ones.
- **Keep handled webhook IDs in your database,** not in memory, so duplicates are skipped across restarts and servers.
- **Handle `reauth_required`.** If a link needs re-approval, mark it disconnected and ask the user to link again. Don't retry automatically.

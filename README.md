# Crystal Partner API example

A small example partner app that links a [Crystal](https://crystalwatermonitor.com) account with OAuth 2.0 and PKCE, then calls the Crystal Partner API with the account owner's permission.

It's a Vue 3 app with a small Express server. The server matters: it holds your client secret, the PKCE verifier and state, and the tokens. None of them ever reach the browser.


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

## Calling the API

There are two ways to try the API once an account is linked.

**Link a pool** works the way an integration would. You start from one of your pools (your ID and name for it), then find the matching Crystal pool, either by searching by name or monitor ID or by scanning the monitor's QR code with your camera. Picking a pool maps it to yours with `PUT /v1/vessels/:publicVesselId/externalId`, which also turns on webhook events for it. The code is in [`src/components/LinkPoolFlow.vue`](src/components/LinkPoolFlow.vue), and the scanner (using [jsQR](https://github.com/cozmo/jsQR)) is in [`src/components/QrScanner.vue`](src/components/QrScanner.vue). Send the QR code's text to Crystal as is: Crystal reads several code formats, so don't parse it yourself. Browsers only allow the camera on `https://` pages and on `localhost`.

The **API calls** card can make each Partner API call: search the account's pools, map one to your own ID, read its status and water history, rename it and unmap it. The forms share their values, and a search fills in `publicVesselId` for the mapping call. Each call shows the request as sent (with the access token hidden) and Crystal's response.

The browser never sends the call to Crystal itself. It asks this app's server, which adds the access token, refreshing it first if it's about to expire. The calls are defined in [`server/api-calls.ts`](server/api-calls.ts), and the refresh is in `accessToken()` in [`server/index.ts`](server/index.ts).

## Webhooks

Crystal can POST an event to your server when something changes, for example when a pool you mapped gets a new water status. The receiver is in [`server/webhooks.ts`](server/webhooks.ts), and its route and event handler are in [`server/index.ts`](server/index.ts).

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

Crystal needs a public HTTPS URL, so put a tunnel in front of the example's server. For example, with [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/):

```sh
cloudflared tunnel --url http://localhost:5191
```

1. Give Crystal `https://<your tunnel host>/api/webhooks/crystal` as your webhook URL. Crystal gives you a signing key (`whsec_…`).
2. Put the key in `.env` as `CRYSTAL_WEBHOOK_SECRET` and restart `npm run dev`. While you switch to a new key, list both, separated by a space.
3. The **Webhooks** card on http://localhost:5190 shows each request: whether it verified, how many signatures it had, and its payload.

The card's **Answer with** menu sets how the receiver answers, so you can watch what Crystal does with each answer: a 500, a 410, a redirect, or an answer that comes too late. It's only for testing, so a real receiver has nothing like it.

## What a real integration should do differently

This example keeps things in memory so it's easy to read. In production:

- **Store tokens in your database,** per (your user, `link_id`), not in a session. A user can link more than one Crystal account, and background jobs need the tokens.
- **Refresh tokens rotate.** Every refresh returns a new refresh token, and the old one stops working. Save the new one before you use the new access token. Refresh from one place, under a lock shared by all your servers, so two refreshes never race.
- **Keep state unguessable, single use, short lived and tied to the user's session.** Never put account IDs or anything meaningful in it. Otherwise someone can attach their Crystal account to your user's account.
- **Use a real session store** (Redis, your database), not express-session's default MemoryStore.
- **Only ask for the scopes you use.**
- **Keep handled webhook IDs in your database,** not in memory, so duplicates are skipped across restarts and servers.
- **Handle `reauth_required`.** If a link needs re-approval, mark it disconnected and ask the user to link again. Don't retry automatically.

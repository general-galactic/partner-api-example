import express from 'express'
import session from 'express-session'
import { loadConfig, redirectUri } from './config.js'
import { LinkedAccounts } from './crystal/linkedAccounts.js'
import { CrystalOAuth } from './crystal/oauth.js'
import { handleWebhookEvent, webhookRoutes } from './crystal/webhookEvents.js'
import { WebhookReceiver } from './crystal/webhooks.js'
import { openDatabase } from './db/Database.js'
import { DatabaseSessionStore, SESSION_LIFETIME_MS } from './db/DatabaseSessionStore.js'
import { exampleRoutes } from './example/routes.js'
import { ExampleSettings } from './example/settings.js'
import { WebhookLog } from './example/webhookLog.js'
import { linkingRoutes } from './linking.js'
import { poolRoutes } from './pools.js'

/**
 * The example partner's backend. The browser only talks to this server; this server talks to Crystal. Keep here,
 * never in the browser: the client secret, the PKCE code verifier, the state, and the tokens.
 *
 * Where things are:
 * - server/crystal/: the Crystal integration itself, what every partner writes. OAuth, the Partner API calls, keeping
 *   the access token fresh, and receiving webhooks.
 * - server/linking.ts and server/pools.ts: this app's routes that use it (link an account, link and read pools).
 * - server/example/: only for the example's page (settings entered on the page, the API calls tab, the webhook list).
 *   A real integration has nothing like it.
 */

const config = loadConfig()
const db = await openDatabase(config.database)

// Crystal: webhooks are verified, then each new event is handled once
const webhooks = new WebhookReceiver([], event => {
    // Crystal has been answered (2xx) already: errors here are this app's, not Crystal's to retry
    handleWebhookEvent(db, event).catch((e: unknown) => console.error('Handling a webhook failed:', e))
})
const settings = new ExampleSettings(db, webhooks)
const oauth = new CrystalOAuth(() => settings.crystalSettings(), redirectUri(config))
const linkedAccounts = new LinkedAccounts(oauth)
const webhookLog = new WebhookLog()

const app = express()
app.set('trust proxy', 1)
app.use(session({
    name: 'partner_example_session',
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    // In the example's database, so a restart doesn't drop your Crystal link (with sqlite or postgres)
    store: new DatabaseSessionStore(db),
    rolling: true,
    cookie: { httpOnly: true, sameSite: 'lax', secure: config.appUrl.startsWith('https:'), maxAge: SESSION_LIFETIME_MS },
}))

app.use(exampleRoutes({ config, db, settings, redirectUri: oauth.redirectUri, linkedAccounts, webhooks, webhookLog }))
app.use(linkingRoutes(oauth, db))
app.use('/api/pools', poolRoutes(db, linkedAccounts))
app.use(webhookRoutes(webhooks, delivery => webhookLog.add(delivery)))

await settings.load()

app.listen(config.port, () => {
    console.log(`Example partner server on http://localhost:${config.port} (open ${config.appUrl}), storing pools in ${db.kind}`)
})

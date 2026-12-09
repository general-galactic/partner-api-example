import express from 'express'
import session from 'express-session'
import { loadConfig, loadEnvFile, redirectUri } from './config.js'
import { LinkedAccounts } from './crystal/linkedAccounts.js'
import { linkingRoutes } from './crystal/linking.js'
import { CrystalOAuth } from './crystal/oauth.js'
import { vesselLinkRoutes } from './crystal/vesselLinks.js'
import { webhookRoutes } from './crystal/webhookEvents.js'
import { WebhookReceiver } from './crystal/webhooks.js'
import { openDatabase } from './db/Database.js'
import { DatabaseSessionStore, SESSION_LIFETIME_MS } from './db/DatabaseSessionStore.js'
import { ExchangeRecorder } from './example/exchanges.js'
import { examplePoolRoutes } from './example/pools.js'
import { exampleRoutes } from './example/routes.js'
import { scopesFromQuery } from './example/scopes.js'
import { webhookInspector } from './example/webhookInspector.js'
import { WebhookLog } from './example/webhookLog.js'

/**
 * The example partner's backend. The browser only talks to this server; this server talks to Crystal. Keep here,
 * never in the browser: the client secret, the PKCE code verifier, the state, and the tokens.
 *
 * Where things are:
 * - server/crystal/: the Crystal integration, what every partner writes. Linking an account (OAuth + PKCE), calling
 *   the Partner API with a fresh access token, linking your pools to Crystal pools, and receiving webhooks.
 * - server/example/: only for the example's page (the connection status, its own stand-in pools, the API calls
 *   tab, the webhook list and test responses). A real integration has nothing like it.
 * - server/db/: this app's database, standing in for yours.
 */

loadEnvFile()
const config = loadConfig()
const db = await openDatabase(config.database)

const webhooks = new WebhookReceiver(config.webhookSecrets)
const oauth = new CrystalOAuth(config.crystal, redirectUri(config))
// Example only: records the Partner API calls made for each request, for the page to show
const exchanges = new ExchangeRecorder()
const linkedAccounts = new LinkedAccounts(oauth, (req, exchange) => exchanges.record(req, exchange))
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

// Example only: the page's status, its stand-in pools, the API calls tab, and the webhook list
app.use(exampleRoutes({ config, redirectUri: oauth.redirectUri, linkedAccounts, webhooks, webhookLog, exchanges }))
app.use('/api/pools', examplePoolRoutes(db))
app.use(webhookInspector(webhooks, webhookLog))

// The Crystal integration
app.use(linkingRoutes(oauth, db, { scopes: scopesFromQuery }))
app.use('/api/pools', exchanges.attachToResponses(), vesselLinkRoutes(db, linkedAccounts))
app.use(webhookRoutes(webhooks, db))

app.listen(config.port, () => {
    console.log(`Example partner server on http://localhost:${config.port} (open ${config.appUrl}), storing pools in ${db.kind}`)
})

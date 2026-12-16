import { retentionConfig, retentionReport, startRetention } from './services/retention.js'
import { createIceConfig } from './services/ice.js'
import { createStorage } from './services/storage.js'
import { startReminders } from './services/reminders.js'
import { workspaceRoutes } from './routes/index.js'
import { createRealtime } from './sockets/index.js'
import { createServer } from 'node:http'
import mongoose from 'mongoose'
import { createMailer } from './services/mail.js'
import { createApp } from './app.js'
import { createAuth } from './services/auth.js'
import { startTeamDeletion } from './services/team-deletion.js'
import { backfillGeneralChannels } from './services/channels.js'
import { MailLimit, PendingRegistration, User } from './models/index.js'
import { ensureUserNameIndex } from './services/user-names.js'
import { createRegistrationVerification } from './services/registration-verification.js'

const port = Number(process.env.PORT ?? 4000)
const clientOrigin = process.env.CLIENT_ORIGIN ?? 'http://localhost:5173'
const auth = createAuth(process.env.JWT_SECRET)
const requireVerification = process.env.REQUIRE_EMAIL_VERIFICATION === 'true'
const mail = createMailer({
  smtpUrl: process.env.SMTP_URL, resendKey: process.env.RESEND_API_KEY, from: process.env.MAIL_FROM, clientOrigin, production: process.env.NODE_ENV === 'production',
  brevoKey: requireVerification ? process.env.BREVO_API_KEY : undefined, brevoFrom: process.env.BREVO_FROM,
})
if (requireVerification && !mail?.verification) throw new Error('Email verification requires Brevo backend credentials')
const verification = requireVerification
  ? createRegistrationVerification({
    secret: process.env.JWT_SECRET, send: mail.verification,
    testRecipient: process.env.VERIFICATION_TEST_RECIPIENT?.trim().toLowerCase(),
  }) : undefined
await mongoose.connect(process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/relay')
await ensureUserNameIndex(User.collection)
if (verification) await MailLimit.init()
if (verification) await PendingRegistration.init()
const iceServers = createIceConfig({
  staticServers: process.env.ICE_SERVERS_JSON, turnUrls: process.env.TURN_URLS, turnSecret: process.env.TURN_SHARED_SECRET,
})
const events = createRealtime({ auth, origin: clientOrigin })
events.email = mail?.notification
const storage = createStorage({ cloud: Boolean(process.env.CLOUDINARY_URL) })
const app = createApp({
  readiness: async () => mongoose.connection.readyState === 1,
  clientOrigin, auth, sendReset: mail?.reset, verification, profileChanged: events.profileChanged, onSessionRevoked: events.disconnect,
  workspace: workspaceRoutes(events, { iceServers, storage }), trustProxy: Number(process.env.TRUST_PROXY ?? 0),
})
const server = createServer(app)
events.attach(server)
startReminders(events)
startTeamDeletion(storage)
void backfillGeneralChannels()
  .then(() => console.log('General channel backfill completed'))
  .catch((error) => console.error('General channel backfill failed:', error.code ?? error.name))
const retention = retentionConfig()
const reportRetention = process.env.DATA_RETENTION_REPORT === 'true'
startRetention(retention, storage, events, { report: reportRetention })
if (reportRetention && !retention.enabled) {
  void retentionReport(retention).then((report) => console.log('Retention dry run %s', JSON.stringify(report)))
    .catch((error) => console.error('Retention dry run failed:', error.code ?? error.name))
}
server.listen(port, process.env.HOST ?? (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'), () => console.log('Relay API listening on port %d', port))

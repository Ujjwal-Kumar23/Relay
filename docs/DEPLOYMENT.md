# Deploy Relay

This runbook uses Render Free for the API and a Vercel project for the client. Use free or existing provider plans and review the billing screen before provisioning. Keep all credentials in provider dashboards or an approved secret store.

## Existing production resources

Reuse the [Relay Vercel project](https://relay-omega-eight.vercel.app), the [Relay Free Render service](https://dashboard.render.com/web/srv-dc7fb58m7kps73e6lib0), and the Atlas `RelayFree` M0 cluster in `Relay-Production`. The API origin is `https://relay-api-a67v.onrender.com`. The Atlas allowlist contains the two outbound ranges returned by the Singapore Render service. Production credentials are stored as separate Render environment variables. The Vercel client receives only the public API origin.

## 1. Reserve the frontend origin

Sign in to Vercel and authorize importing the Relay GitHub repository. Note the canonical production HTTPS origin, with no trailing slash. Set the project root to `client`, leave access to files outside the root enabled for the npm workspace, and use the Vite preset, `npm run build`, and `dist`. Set `VITE_API_URL` once the backend origin is known.

## 2. Prepare production integrations

- **Atlas**. Create an M0 Free cluster. Create a dedicated database user with read/write access to the `relay` database. Use the Drivers connection string with `relay` as the database name. Add the Render service's outbound ranges to the Atlas project access list after the Render service is created. Enter the connection string directly into Render's secret settings. [Atlas Free cluster](https://www.mongodb.com/docs/atlas/tutorial/deploy-free-tier-cluster/) · [Render outbound IPs](https://render.com/docs/outbound-ip-addresses)
- **Cloudinary**. Use a dedicated product environment when available. Set its `CLOUDINARY_URL` in Render. Relay uploads authenticated raw assets and checks conversation membership before proxying a signed download. [Cloudinary access control](https://cloudinary.com/documentation/control_access_to_media)
- **Email**. Verify a sending domain in Resend, create a sending API key, and set `RESEND_API_KEY` and `MAIL_FROM` in Render. Set `MAIL_FROM` to a sender on that verified domain. Use a domain you control. Render Free blocks standard SMTP ports. Relay uses HTTPS with Resend when the key is set and retains SMTP for local Mailpit or other service plans. [Resend send API](https://resend.com/docs/api-reference/emails/send-email) · [Render Free limits](https://render.com/docs/free)
- **TURN**. Provision a coturn-compatible relay on an approved plan. Set its UDP and TLS/TCP URLs in `TURN_URLS` and its shared auth secret in `TURN_SHARED_SECRET`. For the [Metered Free TURN plan](https://www.metered.ca/stun-turn), create a Relay credential and enter its ICE server array in `ICE_SERVERS_JSON`. Use the no-credit-card plan and stay within its published quota. Relay offers those static credentials to authenticated clients, so scope them to Relay and rotate them. Relay issues one-hour client credentials for the coturn configuration.

## 3. Deploy the API

Connect the repository in Render. Verify the **Free** instance selection. Use the repository root with build command `npm ci --omit=dev`, start command `npm run start -w server`, and health check `/api/ready`. The [blueprint](../render.yaml) supplies these defaults. Keep one API instance.

Set `NODE_ENV=production`, `CLIENT_ORIGIN` to the Vercel HTTPS origin, `MONGODB_URI` to the Atlas connection string, and `JWT_SECRET` to a high-entropy value of at least 32 bytes. Let Render supply `PORT`. Add the integration variables from step 2. Keep secrets solely on the API service. Email may remain disabled until a verified sending domain is available. The app stores attachments in MongoDB while Cloudinary is unset and uses STUN while TURN is unset.

Check `/api/health` for liveness and `/api/ready` for database readiness. Render terminates HTTPS and accepts WebSocket upgrades on the same origin. Free instances can spin down between requests. [Render WebSockets](https://render.com/docs/websocket) · [Render Free limitations](https://render.com/docs/free)

## 4. Deploy the frontend and verify

Set `VITE_API_URL` on Vercel to the HTTPS Render origin and deploy the production build. Visit a deep link directly, then sign in. Relay uses revocable bearer sessions for HTTP and the Socket.io handshake. The frontend keeps the bearer token in per-tab session storage. Cross-origin cookies are unnecessary. Keep Render's REST and socket origin allowlist on the canonical Vercel origin.

Use two dedicated test accounts to check registration, sign-in, private and group messages, activity notifications, and authorized file upload, preview, and download. Check password reset against an inbox you control and verify opt-in notification delivery. Test audio, video, and screen sharing between two networks and inspect the selected ICE pair for a relay candidate. Record the deployed URLs and observed results in [PROGRESS.md](../PROGRESS.md) after those checks pass.

## Account name uniqueness

Before releasing the first name-uniqueness build, run `npm run audit:names -w server` with `NAME_AUDIT_MONGODB_URI` set to an authorized read-only connection to the production database. The audit projects only account IDs, names, and normalized keys. It includes disabled accounts and reports conflicts without writing data. Resolve any reported conflicts explicitly with the account owner and rerun the audit before releasing.

During the first rolling deployment, the unique index skips records without a name key so the retiring API can finish serving requests. The new API backfills only internal name keys, requires a key on registrations and profile name changes, and checks the collection before accepting traffic. After the previous instance has retired, rerun the read-only audit to confirm the index is present and there are zero missing, stale, or duplicate keys. If the audit reports missing or stale keys and no duplicate names, rerun the name-key backfill. Review any newly reported duplicates before making further account changes.


## Mobile release and retention

Deploy the mobile UI with DATA_RETENTION_ENABLED unset or false. DATA_RETENTION_HOURS defaults to 24. To collect a read-only report, temporarily set DATA_RETENTION_REPORT=true while deletion is disabled, deploy the same commit, and read the aggregate-only Retention dry run line in Render logs. Remove the report flag and redeploy the same commit after collecting the counts. Production connection and provider credentials stay on Render.

The report estimates eligible logical BSON, local binary bytes included in BSON, and Cloudinary bytes separately. It also shows older uploads with no message reference, collection sizes where measurable, and database size when permitted. Logical data removal does not immediately shrink allocated storage.

After explicit production approval, set DATA_RETENTION_ENABLED=true and deploy with the selected DATA_RETENTION_HOURS. The API gates reads immediately and creates TTL indexes named retention_message_created and retention_message_notice_created. Leave DATA_RETENTION_REPORT=true for the first active deployment to log aggregate-only verification snapshots, including the actual index keys, durations and partial filters. Remove the temporary flag and redeploy after verifying cleanup. Messages and chat notifications age independently of Render. Attachment metadata, MongoDB binaries, Cloudinary objects, completed instant calls, and receipt timestamps are reconciled on startup and in bounded periodic batches. The Cloudinary path retries failures and preserves keys with surviving references.

Changing DATA_RETENTION_HOURS updates TTL durations through MongoDB collMod and may make existing data immediately eligible. Verify the database role can use that command before approving a shorter period. To stop deletion after activation, disable retention and explicitly remove only the two retention TTL indexes using authorized database administration. Atlas continues applying installed TTL indexes independently of API configuration. [MongoDB TTL indexes](https://www.mongodb.com/docs/manual/core/index-ttl/)

## Optional verification for new registrations

Keep `REQUIRE_EMAIL_VERIFICATION=false` until release approval. The disabled path ignores the Brevo credentials and retains the existing registration, login and mail transports. Existing accounts can sign in regardless of verification status. No user migration is needed.

When enabled, the server requires `BREVO_API_KEY` and a verified mailbox in `BREVO_FROM`. Use the backend secret store. Keep `VERIFICATION_TEST_RECIPIENT` unset except during single-inbox tests. The client must support the registration challenge before the server flag changes. Switching the flag off stops challenge handling. Pending users would need to restart registration.

OTP uses Brevo HTTPS. Resets and notifications retain Resend or SMTP when configured, otherwise they use Brevo while verification is on. Brevo sends use atomic MongoDB reservations over a rolling 24 hours. Verification and notification sends share 250 slots. Password resets have 50 separate slots. A rejected or timed-out request retains its slot. Use one shared database for all instances and avoid other senders on the same Brevo account. Independent databases, manual sends and other applications are outside this limit.

A code lasts five minutes with five guesses. A resend replaces the previous code after a 60-second cooldown. The limits are four sends per mailbox per rolling day and ten reservations per IP per hour. Verify proxy attribution before rollout. Use isolated accounts and simulated mail for automated tests. Confirm recipient authentication headers separately.

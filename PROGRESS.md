# Progress

## Phase 1 — Workspace foundation

- Added separate React/Vite/Tailwind and Express packages with a shared npm lockfile.
- Added the Relay status page, the Express health endpoint, and Vite proxy configuration.
- Added environment examples, a local MongoDB Compose service, a README and an implementation plan.
- Passed lint, one HTTP integration test, the production client build and a development HTTP smoke check through Vite to Express.

## Phase 2 — Auth and data

- Added MongoDB connection handling, Mongoose models and indexes, JWT sessions, profile preferences and password recovery.
- Passed the database-backed registration, login, logout, profile and reset integration test. Recovery delivery used the injected test sender.

## Phase 3 — Workspace UI

- Added React Router protected routes, Redux account state, responsive navigation, account forms, loading and error states, and light and dark themes.
- The production build passed. Desktop and narrow viewport checks passed in the follow-up browser suite.

## Phase 4 — Chat

- Added direct and group chat, scoped realtime message and typing events, presence, replies, edits, deletion, reactions, pinning, search and read state.
- Integration tests passed for direct conversation reuse, typing and delivery, unread counters, receipts, reactions, and restricted access.

## Phase 5 — Teams and channels

- Added team settings, roles and invitations, channel privacy and announcements.
- Integration tests passed for invitation acceptance, channel visibility, role checks, announcements and removal.

## Phase 6 — Calls

- Added meeting access and Socket.io signaling, participant rosters, incoming calls, WebRTC media and screen sharing controls.
- Integration tests passed for invited users, isolated signaling, peer departure and meeting end. Browser media verification passed with simulated capture sources.

## Phase 7 — Calendar

- Added day, week and month views, scheduling and editing, RSVP, cancellation, history and reminders.
- Integration tests passed for calendar filters, organizer permissions, RSVP and deduplicated reminders.

## Phase 8 — Files and activity

- Added validated uploads, authorized downloads, previews, file search, activity, mentions and reminders.
- Integration tests passed against local storage for upload validation, pre-share access, permissions, downloads, search and read state. Cloudinary needs a configured test account for live verification.

## Phase 9 — Administration and settings

- Added platform statistics, account and role management, team and channel renaming, content reporting and moderation, and audit records.
- Integration tests passed for role gates, account disabling, audit records, reporting and removal.

## Follow-up verification

- Audit identified an unanswered WebRTC negotiation issue, preview coverage gaps, unconfigured local SMTP, and an undefined IP in rate-limit headers when a browser request closed early.
- WebRTC now attaches the answering peer's tracks to the offered transceivers. An Edge run received video in both directions and received the replacement screen track from controlled capture before stopping at a later settings selector.
- Local Mailpit is bound to loopback. Reset messages use a token fragment, production SMTP requires TLS, and the reset frontend sends the token only to the API.
- Refined conversation navigation, meeting tiles, participant controls, incoming-call alerts and mobile layout. The activity badge now requests only the unread count.
- Lint, client build, and ten database-backed API/Socket.io tests passed during the follow-up. The final expanded browser verification passed.

- The expanded Edge end-to-end suite passed for desktop and mobile, including three-account group messaging, direct messaging, channel delivery, typing, online and offline presence, and read receipts, live activity, audio RTP, bidirectional video, controlled screen sharing, image and PDF preview, attachment download, calendar, administration, dark mode and actual Mailpit password recovery.
- npm audit reported zero vulnerabilities. Native Edge tab capture was verified in the next pass. OS window or full-desktop capture, a deployed TURN relay, hosted SMTP and Cloudinary still need environment verification.

## Production preparation and workspace refinement

- Verified native Edge tab capture between two browser sessions by checking the remote video frames. The suite also exercised audio RTP, two-way video, and stop-sharing controls.
- Added personal pinned and archived views, conversation menus, scoped message search, and global search result filters. Unread counts now use a batched aggregation and global search populates only matching conversation summaries.
- Added a seven-day administrator activity view and retained account, moderation, and audit controls.
- Prepared short-lived TURN credentials, authenticated Cloudinary downloads, verified opt-in notification email, and a MongoDB connection readiness endpoint.
- Updated configuration and deployment instructions for Vercel, Render, Atlas, TURN, Cloudinary, and hosted SMTP. Per user direction, production provider configuration was prepared locally. No provider accounts were configured or deployment performed.
- Passed lint, the production build, all 13 Node tests, and both Edge modes. New coverage includes personal chat preferences and access, message search, email opt-in gating, TURN credential generation, and administrator analytics. Both Edge modes exercised three accounts, media, file access, and Mailpit recovery.
- Live Vite preview and API readiness succeeded. OS window and full-desktop selection, network relay selection, and production service delivery remain outside the local checks.

## Local collaboration enhancements

- Added an attachment drop zone, microphone voice notes and audio preview, text formatting, emoji insertion, channel mentions, and access-checked text forwarding.
- Added optional meeting lobbies, organizer admission and moderation, consent rounds for browser-local recording, and capability-gated camera background blur. Calendar reminders now support configurable lead times.
- Added organization and department management, onboarding, keyboard shortcuts, account status messages, notification tones, and dark-mode and mobile refinements.
- The first lint, build, 13-test API regression, and native-tab Edge regression passed before the expanded acceptance checks. The expanded suite then passed lint, the production build, all 16 Node tests, and the three-account Edge run with native tab capture.
- Verified drag-and-drop upload, voice capture and audio preview, formatted text and emoji, forwarding to a group, onboarding dismissal, keyboard search and send, and department creation in Edge. The recording test captured media only after consent and validated a nonempty organizer download after withdrawal.
- Separated per-account workspace throttling from the shared IP limit, reused successful uploads on retry, and indexed loaded chat messages by ID for reply rendering.
- Native monitor capture passed in isolated Edge with the native picker. The test verified the monitor capture track was attached to the WebRTC sender and the other browser continued decoding frames. Native window selection timed out in headless Edge. Hardware background blur and the sound heard on physical speakers were not verified.
- Relay stayed available at http://localhost:5173. No deployment or external credentials were used.

## Final UI, stability, and portfolio pass

- Refined sign-in, workspace navigation, chat, meeting controls, calendar and admin layouts. Added password visibility, consistent narrow-screen spacing, a bounded chat scroll area, and route-level loading and error recovery.
- Preserved valid sessions during transient failures. Added an offline banner, live reconnect state, call retry, stale-data retention, and clearer network and throttling errors. Realtime subscriptions now remain stable across rerenders.
- Split calendar, files, activity, and administration into separate client chunks. Reviewed package usage and environment exclusions. The manifest packages are used by the client, server, build, or tests. Local services and data remain available.
- Rewrote the README for GitHub and added a CI workflow for install, lint, integration tests, and build. CI configuration has not been run on GitHub.
- The local production build, lint, all 16 Node tests, npm audit with zero reported vulnerabilities, and an Edge run with session recovery, chat reconnect, mobile layout checks, and the blur control passed. Hardware-only verification remains separate.
- The final Edge run also passed interruption of an active call, restored two-way video after reconnect, and measured nonzero audio energy at both receivers. It checked narrow layouts across chat, calendar, meetings, files, and settings. This validates decoded audio in the browser and leaves physical audio output and hardware blur to the README acceptance checks.
- Native window sharing was retried in the final headless Edge run. The picker did not complete within the 30-second check. The final native-tab run passed, and the previous isolated full-desktop run remains recorded above. The README includes headed-browser steps. No deployment or external credentials were used.

## GitHub release preparation

- Reviewed the workspace and Git exclusions. Local environment files, package credentials, private keys, databases, caches, dependencies, build output, and test reports are excluded. The environment examples contain defaults and placeholders.
- Added architecture diagrams, first-release instructions, four visually reviewed screenshots from a disposable fictional workspace, and a reproducible screenshot runner. Local documentation links resolve.
- Verified lint, the production build, all 16 Node tests, Edge with native tab sharing and local password recovery, and npm audit with zero reported vulnerabilities. A clean release copy also passed npm ci, lint, build, and all Node tests, and the seed created three fictional accounts in a disposable database. The clean install emitted an ESLint 9 support warning.
- The GitHub Actions file passed actionlint 1.7.12, and the job commands passed locally. Docker Compose configuration validated. Its daemon was unavailable, so runtime checks used local MongoDB and Mailpit. Hosted CI awaits its first GitHub run.
- Removed generated release-check files and the redundant Mailpit download archive. The live databases, development tools, and screenshots were preserved. Relay's readiness endpoint remained available through localhost:5173.
- Initialized main and prepared the staged initial release. No commit, remote, push, or deployment was created.

## Internet deployment preparation

- Confirmed GitHub Actions passed for commit 54f92e1. Switched the Render blueprint to Free and added a Resend HTTPS transport for password reset and notifications. Local SMTP remains available.
- Documented Atlas, Cloudinary, Render, Vercel, TURN and email setup. Live URLs and production tests await provider account authorization.
- Local lint, production build, 18 Node tests, and the Edge browser regression with native tab capture and Mailpit passed. Resend request formatting and redacted error handling were tested with a mock HTTPS transport.

## Live deployment · 2 December 2026

- Frontend is live on [Vercel](https://relay-omega-eight.vercel.app). The existing [Render Free API](https://relay-api-a67v.onrender.com/api/ready) is healthy against the existing Atlas M0 cluster. Atlas access is scoped to the Render service's published outbound CIDRs.
- Fixed Render startup by replacing a malformed secret-file setup with separate secret environment entries and restoring the standard API start command. Configured the Vercel API URL and Render’s exact production origin.
- Production smoke checks passed for registration, sign-in, direct and group chat, activity notifications, authorized attachment uploads and downloads, nonmember denial, HTTPS and secure WebSockets. Two browser sessions received audio and video on the same network, and the remote browser decoded the shared native tab.
- Cloudinary and TURN are awaiting provider configuration. Attachments currently use MongoDB and calls use STUN. Cross-network TURN relay and production email were not exercised. Email is deferred until a verified sending domain is available.
- GitHub Actions passed for deployment source commit d51027e. No paid resources were purchased.


## Chat upgrade

- Added a scalable dark-green and mint Relay mark and a dynamic favicon with local unread totals.
- Added server-backed unread totals, foreground read handling, chat previews and personal conversation mute preferences.
- Added inline member mentions, safe linked URLs, floating message actions and reactions, and a compact composer with removable attachment previews.
- Added permission-based desktop alerts with preview controls and cross-tab deduplication for message alerts.
- Passed lint, the production build, and all 18 backend tests against isolated local MongoDB, including Socket.io integration.
- Passed the multi-user desktop and mobile workspace regression in Edge and Chrome, including background-tab read handling, cross-tab title and favicon updates, mentions, links, calls and screen sharing.
- Captured updated sign-in, desktop chat, message actions and mobile dark-mode screenshots. Native desktop notification display, audible playback and Firefox remain unverified.


## Mobile layout and approval-gated retention

- Added compact mobile navigation, a conversation menu and a composer tools menu. Desktop keeps its existing rail and toolbar.
- Added configurable rolling retention, scoped Atlas TTL indexes, dependent cleanup, access filtering, and an aggregate-only dry-run report.
- Production deletion remains disabled pending approval. Scheduled events, older unclassified calls, permanent workspace data and moderation logs are retained.

- Added active retention verification logs with actual TTL definitions and cleanup counts. Open clients refresh their retention policy and cached content on reconnection and retention events.


## Presence and desktop notifications

- Added authenticated presence snapshots, multi-session presence, and conversation-scoped typing with explicit stop and inactivity expiry.
- Added the compact green permission banner, persistent per-browser notification controls, and a real service-worker notification path.
- Added notification categories, background-tab deduplication, call alert dismissal and click routing. Preserved unread counters and 24-hour retention.


## Windows desktop alert delivery

- Removed stale foreground locks from notification routing and check the browser's current client focus and visibility.
- Submit through the activated root service worker registration and record delivery only after browser acceptance. Failed submissions remain retryable.
- Added bounded worker startup, per-alert cross-tab coordination, and redacted delivery diagnostics.


## Chat interface and conversation management

- Added compact desktop headers, aligned chat bubbles and a unified composer while preserving the mobile menus.
- Added direct Sent and Seen states and author-only group receipt details with first-recorded timestamps.
- Added personal chat clearing, group membership administration, group pictures, and group access revocation. Existing accounts and the retention policy remain in use.

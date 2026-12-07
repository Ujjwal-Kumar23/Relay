# Relay

Relay is a real-time collaboration workspace for small teams. It combines group and direct messaging, team channels, browser meetings, shared files, and a calendar in a responsive interface with original branding.

## Live deployment

- [Relay workspace](https://relay-omega-eight.vercel.app)
- [API readiness](https://relay-api-a67v.onrender.com/api/ready)

The API uses Render Free and MongoDB Atlas M0. The API can take a moment to wake after inactivity. See the [production runbook](docs/DEPLOYMENT.md) for integration setup and operational checks.

## Screenshots

![Relay chat with a pinned conversation and formatted messages](docs/screenshots/chat.png)

[Message actions](docs/screenshots/chat-actions.png) ? [Mobile dark mode](docs/screenshots/chat-mobile-dark.png) ? [Sign-in](docs/screenshots/sign-in.png) · [Calendar](docs/screenshots/calendar.png) · [Administration](docs/screenshots/administration.png)

Screenshots were captured in an isolated workspace with fictional accounts. See [release checks](docs/RELEASE.md#regenerate-screenshots) to reproduce them.

## Features

| Area | What you can do |
| --- | --- |
| Chat | Send direct and group messages, reply and react, search a conversation, pin or archive chats, record voice notes, and drop in attachments. Forwarding copies text between conversations you can access. |
| Teams | Create public and private channels, invite teammates, manage team roles, and publish announcements. |
| Meetings | Make audio and video calls, share a browser surface, admit or remove participants, and record locally after everyone consents. |
| Calendar | Schedule, reschedule, cancel, and RSVP to meetings. Set reminder lead times and browse day, week, or month views. |
| Files | Upload and download conversation attachments, with previews for images, PDFs, and audio. |
| Workspace | Set availability, a custom status and notification tones. Use dark mode, keyboard shortcuts and the onboarding guide. |
| Administration | Manage accounts, teams, departments and reports. Review audit logs and seven-day activity counts. |

## Architecture

~~~mermaid
flowchart LR
    Browser["React workspace"] -->|"HTTPS REST"| API["Express API"]
    Browser <-->|"Socket.io events and signaling"| API
    Browser <-->|"WebRTC media"| Peer["Meeting participant"]
    API --> Database[("MongoDB")]
    API --> Storage["Cloudinary storage, optional locally"]
    API --> SMTP["SMTP delivery"]
    Browser -.-> TURN["TURN relay, when needed"]
~~~

The client is a Vite and React application with React Router and Redux Toolkit. Express owns authorization, persistence, file delivery and authenticated Socket.io events. Mongoose models store workspace data. WebRTC uses a small-group mesh with up to six participants. A recording is saved in the organizer’s browser after unanimous consent, and stops on withdrawal or a roster change. Presence, lobby and recording-round state are process-local.

- `client/` contains the UI, routes, media hooks and API client.
- `server/` contains the API, models, sockets, integration tests and browser tests.
- [Architecture diagrams](docs/ARCHITECTURE.md) describe the session, call, and deployment flows.
- [Release checklist](docs/RELEASE.md) covers screenshot generation, verification, and first-push commands.
- [API reference](API.md) documents REST endpoints and Socket.io events. [PROGRESS.md](PROGRESS.md) records verification and open items.

## Run locally

Use Node.js 22.12 or later, npm, and Docker Compose. From the Relay project root:

~~~sh
npm ci
docker compose up -d
~~~

Copy `server/.env.example` to `server/.env`. Generate a secret with:

~~~sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
~~~

Set `JWT_SECRET` to the generated value in `server/.env`. Keep the example MongoDB, Mailpit and `CLIENT_ORIGIN` values when using Compose. With an existing MongoDB service, set `MONGODB_URI` to its connection string.

Start the two development services in separate terminals:

~~~sh
npm run dev:server
npm run dev:client
~~~

Open [Relay](http://localhost:5173) and register. Use a second browser profile to test calls and messages. Password reset emails appear in [Mailpit](http://localhost:8025). To run Mailpit natively, bind its SMTP and web listeners to loopback with `mailpit.exe --listen 127.0.0.1:8025 --smtp 127.0.0.1:1025`.

To provision an administrator, set `RELAY_ADMIN_EMAIL` and `RELAY_SEED_PASSWORD` in `server/.env`, then run `npm run seed -w server`. Append `-- --sample` to seed a local Studio team with `alex@relay.example` and `jordan@relay.example`. New sample accounts share the supplied password. Existing account credentials are preserved.

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| Ctrl+Shift+K or Command+Shift+K | Focus workspace search |
| Ctrl+Enter or Command+Enter | Send the current chat draft |
| Escape | Close a focused menu |

## Verification

~~~sh
npm run lint
npm test
npm run build
npm run test:browser
~~~

The API tests use an ephemeral MongoDB binary by default. Set `TEST_MONGODB_URI` to a test MongoDB instance to skip the download. The suite creates and removes uniquely named test databases. Build the client before running the browser tests. They use Microsoft Edge by default, or an executable supplied through `RELAY_TEST_BROWSER`. Set `RELAY_TEST_MAILPIT=http://127.0.0.1:8025` to include local reset email. Set `RELAY_TEST_NATIVE_SCREEN` to `1`, `screen`, or `window` to try native tab, full-desktop, or window capture.

### Manual checks and constraints

- Verify the native window picker in a headed browser with OS screen capture permission. Confirm sound through physical speakers and use a camera that advertises controllable background blur.
- Local calls are mesh-based. Validate a relay candidate pair across separate networks when configuring TURN. Horizontal API scaling requires shared presence, room, and rate-limit state.
- Forwarding copies text, and leaves attachments in the source conversation. Meeting recordings are browser-local, limited to five minutes per segment, and downloadable during the call.
- Local files are stored in MongoDB unless Cloudinary is configured. Hosted SMTP, Atlas networking, production file delivery and deployed deep links require environment-specific checks.
- Keep secrets in environment files or hosting settings. The client’s bearer token lives in per-tab session storage. Serve production over HTTPS and keep the client origin restricted to the deployed UI.

### Hardware acceptance checklist

1. Open Relay in two browser profiles on a device with a camera and microphone. Join a video call and confirm both people can hear each other through the selected speakers or headphones.
2. In a headed browser, grant screen capture permission. Select **Share screen**, choose a window with recognizable content, and verify the other participant sees updates and that sharing stops when requested. The optional Edge runner can use `RELAY_TEST_HEADED=1` together with `RELAY_TEST_NATIVE_SCREEN=window`.
3. On a camera that offers two-way control over background blur, turn blur on and off and verify the other participant sees the background change. The automated test exercises the controls with simulated camera capabilities.

## Deployment preparation

See the [production deployment runbook](docs/DEPLOYMENT.md) for provider setup and live acceptance checks.

1. Create a database on MongoDB Atlas, create a scoped database user, and allow the Render service to connect.
2. Create a Render Free Node service using the repository root and [render.yaml](render.yaml). Build with `npm ci --omit=dev`. Start with `npm run start -w server`. Point readiness checks at `/api/ready`, and use `/api/health` for liveness.
3. Set the Render environment variables below through the hosting dashboard. Keep the API on one instance while socket state is process-local.
4. Import the repository into Vercel with `client` as the project root. Allow access to the shared workspace for dependency installation, use `npm run build`, and set only `VITE_API_URL` to the HTTPS Render origin. The checked-in Vercel configuration rewrites deep links to the SPA.
5. Set Render’s `CLIENT_ORIGIN` to the exact Vercel origin. Verify readiness, authentication, a deep link, password reset, private attachment access, and a call between separate networks before sharing the deployment.

| Render variable | Purpose |
| --- | --- |
| `MONGODB_URI`, `JWT_SECRET`, `CLIENT_ORIGIN` | Atlas connection, signing key and allowed HTTPS frontend origin |
| `RESEND_API_KEY`, `MAIL_FROM` | Resend HTTPS API and verified sender for password reset and opt-in notifications on Render Free |
| `CLOUDINARY_URL` | Authenticated file storage. The API checks authorization before proxying a short-lived private download. |
| `TURN_URLS`, `TURN_SHARED_SECRET` | Server-side coturn configuration. Relay issues one-hour credentials. Static provider settings can instead be supplied through `ICE_SERVERS_JSON`. |

Provider documentation covers [Render SMTP](https://render.com/articles/can-i-send-email-over-smtp-from-render), [Cloudinary access control](https://cloudinary.com/documentation/control_access_to_media) and [coturn](https://github.com/coturn/coturn/blob/master/man/man1/turnserver.1).


### Chat notifications

Relay counts unread direct, group and channel messages using server-side read receipts. The workspace navigation, conversation sidebar and tab title update after Socket.io events, and reconnecting refreshes the counts. A conversation advances its read receipt when the window has focus and the thread is at the latest messages. Activity has its own read state.

In Settings, select **Notification sound** and optionally enable **Desktop notifications** with a sender-only or sender-and-preview display. Desktop notification preferences are per account and browser. Mute individual conversations from their options menu. A muted conversation still contributes to unread counts. Sound playback may require interacting with Relay first. Desktop notifications require browser permission, a secure context and operating system support. In browsers without Web Locks, the tab badge and in-app counts still work and message sound and desktop alerts are disabled. Notification delivery requires an open, connected Relay tab. Browser or operating system suspension can delay live events. Relay does not implement Web Push. The desktop notification constructor is unavailable on most mobile browsers. [Notifications API](https://developer.mozilla.org/en-US/docs/Web/API/Notification/Notification)

Type **@** in the composer to pick a conversation member. Use the arrow keys and Enter or Tab to select. Enter sends and Shift+Enter creates a new line. Message actions are available from the three-dot menu, and reactions can be selected from the compact toolbar or the reaction picker.

### Mobile chat and data retention

On phones, the header navigation menu contains workspace sections and unread counts. Open the conversation menu for calling, search, pinned messages and chat preferences. Use the plus button beside the composer for formatting, files, images and voice messages.

See the [data privacy and retention policy](docs/PRIVACY.md) and [deployment guide](docs/DEPLOYMENT.md). Production activation requires approval of a read-only report.

Mobile comparison: [Before](docs/screenshots/chat-mobile-before.png) ? [Updated chat](docs/screenshots/chat-mobile-dark.png) ? [Navigation](docs/screenshots/chat-mobile-navigation.png) ? [Conversation menu](docs/screenshots/chat-mobile-conversation.png) ? [Composer](docs/screenshots/chat-mobile-composer.png)


### Presence and desktop notifications

An authenticated live session makes a member online. Relay updates conversation status and typing through Socket.io, and expires typing indicators after about two seconds. Availability and custom status remain separate from connection state.

Use the banner or Settings to grant desktop permission once and enable all alert categories. Settings stores category choices, preview privacy, and sound preferences per account in the current browser profile. Relay keeps unread counts independent of desktop permission and alert muting. The browser may require a click or keypress before playing sounds.

Relay submits desktop alerts to the operating system through the Notifications API and a service worker. A notification can focus its originating tab and open the related chat or meeting. Supported browsers can display call actions. Opening an incoming call leads to the normal join screen so camera and microphone consent stay in the call UI. Relay needs an open signed-in tab with a working connection. OS focus modes and browser suspension can delay or suppress alerts. Relay has no Web Push for a fully closed browser.

[Permission banner](docs/screenshots/notification-banner.png) ? [Notification settings](docs/screenshots/notification-settings.png) ? [Online](docs/screenshots/notification-online.png) ? [Offline](docs/screenshots/notification-offline.png) ? [Typing](docs/screenshots/notification-typing.png)


If alerts are missing, open **Settings ? Notifications ? Delivery diagnostics** and use **Send test notification**. Diagnostics show the permission, service worker activation, Socket.io category, suppression reason and whether the browser accepted submission. They exclude message text, conversation IDs and tokens. Windows controls whether accepted alerts appear as banners or in Notification Center. Check **Settings ? System ? Notifications** for the browser and for Windows Do not disturb.


### Chat receipts and management

Sent messages appear on the right with Sent or Seen in direct chats. For groups, the author can open Seen by to view individual readers and the first recorded read time. Existing messages can show a reader without a timestamp when only an older conversation read marker is available.

Delete chat clears the requesting member's history and hides it from search, unread counts and files. A new message returns the conversation to the chat list. Group information includes the roster, roles and presence, and administrators can manage membership and the group picture. Leave group removes personal membership. Delete group revokes access for everyone and keeps a deletion marker while existing communication records age out under the retention policy.

[Previous desktop chat](docs/screenshots/notification-banner.png) ? [Updated desktop](docs/screenshots/chat-bubbles-desktop.png) ? [Updated mobile](docs/screenshots/chat-bubbles-mobile.png) ? [Group members](docs/screenshots/chat-group-members.png) ? [Group receipts](docs/screenshots/chat-group-receipts.png)

# Relay implementation plan

Relay is a collaboration workspace with original branding. The client and API deploy independently and use a shared npm lockfile.

| Phase | Implementation | Acceptance check |
| --- | --- | --- |
| 1 | npm workspaces, Vite and Tailwind client, Express service, lint and test scripts, local MongoDB container | Build client, lint both packages, exercise API health over HTTP |
| 2 | MongoDB schemas and indexes, JWT sessions and logout, password recovery, settings and profile uploads | Register and sign in, revoke a session, exercise reset and authorization boundaries |
| 3 | Responsive navigation, global search, inbox, protected routing, theme and loading/error states | Exercise keyboard navigation and mobile and desktop layouts |
| 4 | Direct and group conversations, read state, replies, edit/delete, reactions, pins, presence and typing | Verify two authenticated clients receive authorized events and reconnect consistently |
| 5 | Team membership, role policies, channel visibility, invitations and announcements | Verify owner, admin and member behavior and private channel access |
| 6 | Authorized Socket.io signaling and small-group WebRTC, incoming calls, screen sharing and meeting links | Exercise two-way media and screen sharing across separate browsers with TURN |
| 7 | Calendar views, scheduling, RSVP, reminders, cancellation and meeting history | Verify edits, reminders and timezone handling |
| 8 | Authorized Cloudinary storage and downloads, previews, file search, mentions and activity inbox | Verify content validation, resource isolation and notification delivery |
| 9 | Admin users, teams, moderation and audit tools, account preferences | Verify role changes, moderation actions and audit records |
| 10 | Seed, deployment configuration, API docs, security review and end-to-end checks | Verify build, lint and tests, then smoke test the configured staging environment |

## Data and authorization

Use User, Conversation, Message, Team, Channel, Meeting, Notification, Attachment, Invitation and ActivityLog models. Design indexes around normalized identity, membership, chronological pagination, scheduled reminders and unread records. Authorize resource access in the service layer for both REST and sockets. Store attachment ownership and scope with each object. Keep WebRTC signaling separate from media transport so a future SFU can replace the mesh transport.

## External dependencies

Production will require MongoDB Atlas, Cloudinary, a transactional email provider, and STUN/TURN. Target Vercel for the client and Render for the long-running API and socket service. Record actual configuration and verification in PROGRESS.md as each phase lands.

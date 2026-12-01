# Relay API

Base path `/api`. Send `Authorization: Bearer <token>` on protected endpoints. Bodies and responses are JSON unless specified. Failures include an `error` field. MongoDB identifiers are 24 hexadecimal characters. Dates use ISO 8601 UTC. List endpoints cap their results. Conversation messages support cursor pagination.

| Method and route | Purpose and body |
| --- | --- |
| GET /health | Service liveness |
| GET /ready | Database connection readiness |
| POST /auth/register | `name`, `email`, `password`. Returns token and user |
| POST /auth/login | `email`, `password`. Returns token and user |
| POST /auth/forgot | `email`. Requests a reset email |
| POST /auth/reset | `token`, `password`. Consumes the one-time reset token |
| GET or PATCH /auth/me | Get profile or update `name`, `status`, `theme`, `notifications` |
| PUT /auth/me/avatar | Raw image bytes, up to 1 MB |
| GET /auth/avatars/:userId | Authorized image bytes |
| POST /auth/password | `current`, `password`. Revokes existing sessions |
| POST /auth/logout | Revokes the current session |
| GET /people?q= | Find active users by name or email |
| GET /conversations/:id | Authorized conversation details |
| PATCH /conversations/:id/preferences | Set personal pinned and/or archived state |
| GET /conversations/:id/search?q= | Search messages in this conversation |
| GET or POST /conversations | List accessible threads or create using `members` and optional `title` |
| GET /conversations/:id/messages?before= | Up to 50 messages in chronological order. Returns `messages` and `more` |
| POST /conversations/:id/forward | `source` conversation ID and `message` ID. Copies authorized message text. |
| POST /conversations/:id/messages | `body`, optional `replyTo`, `attachments`, `announcement` |
| PATCH /conversations/:id/messages/:messageId | One of `body`, `pinned`, `emoji`, or `remove: true` |
| PUT /conversations/:id/read | `message` ID, advances the read cursor |
| GET /search?q= | Conversations, messages and attached files accessible to the caller |
| GET or POST /teams | List memberships or create using `name`, `description` |
| GET or PATCH /teams/:id | Team and visible channels, or update as an owner/admin |
| POST /teams/:id/channels | `name`, `private`, `members` |
| PATCH /teams/:id/channels/:channelId | `name`, `private`, `members` |
| POST /teams/:id/invitations | Invite a `user` ID |
| GET /invitations | Pending invitations |
| PUT /invitations/:id | `status` is `accepted` or `declined` |
| PUT or DELETE /teams/:id/members/:userId | Update a `role` as owner or remove an eligible member |
| GET /meetings?from=&to=&upcoming= | List invited meetings with optional UTC range or upcoming filter |
| POST /meetings | `title`, optional `participants`, `video`, `lobby`, `reminderMinutes`, `startsAt`, `endsAt`, or `conversation` ID |
| GET or PATCH /meetings/:id | Meeting details, or update as organizer with scheduling fields or `cancelled: true` |
| PUT /meetings/:id/rsvp | `response` is `accepted`, `declined`, or `tentative` |
| GET /ice | ICE server configuration for authenticated members |
| GET /files?q= | Search accessible attachments |
| POST /files/:conversationId | Multipart field `file`, up to 8 MB. Attach its ID when posting a message |
| GET /files/:id/content | Authorized attachment download |
| GET /activity | Recent items and unread count |
| GET /activity/unread | Unread count for the workspace badge |
| PUT /activity/read-all | Mark all notifications read |
| PUT /activity/:id/read | Mark one notification read |
| POST /reports | `message`, `reason` for an accessible message |
| GET /admin | Platform totals and open reports |
| GET /admin/analytics | Seven days of registrations, messages, and meetings in UTC |
| GET /admin/users?q= | Search users |
| PATCH /admin/users/:id | Update `role` and/or `disabled` |
| GET /admin/teams?q= | Search teams and list their channels |
| PATCH /admin/teams/:id | Update `name` |
| PATCH /admin/channels/:id | Update `name` |
| GET /admin/audit?reports=true | Activity log or open report queue |
| PATCH /admin/reports/:id | Resolve with `remove` boolean |

## Realtime

Connect Socket.io at `/socket.io` with `auth.token`. Server events `conversation`, `message`, `read`, `team`, `meeting`, and `activity` invalidate relevant client data. `presence` carries `user` and `online`. Send `typing` with a conversation ID. Peers receive `typing` with `id` and `user`.

Invited users receive `incoming-call` for immediate calls. Send `meeting:join` with a meeting ID and wait for the acknowledgement, which contains `peers` or an `error`. Send `meeting:signal` with a `target` socket ID and either a WebRTC `description` or ICE `candidate`. The server relays signals only between active meeting peers. Send `meeting:leave` to exit. Participants receive peer departure and meeting end events.


Socket.io `meeting:join` can acknowledge `waiting: true` for a lobby. An organizer can submit `meeting:control` with `admit`, `deny`, `mute`, `remove`, `request-recording`, or `stop-recording`. The `consent` action takes the current recording `round` and a boolean. A roster change stops the recording round.

Platform administrators can read or rename the workspace via `GET /admin/organization` and `PUT /admin/organization`, create or rename departments under `/admin/organization/departments`, and use `PUT /admin/organization/members/:userId` to assign a department ID or `null`.
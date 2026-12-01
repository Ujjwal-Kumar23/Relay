# Relay architecture

Relay is an npm workspace with two deployable applications. The React client is built as a static site. The Express service provides the authenticated API, realtime events, and WebRTC signaling. MongoDB is the durable store.

| Location | Responsibility |
| --- | --- |
| `client/src/pages` and `client/src/layouts` | Routes, workspace navigation, and user workflows |
| `client/src/hooks` and `client/src/context` | Media, connection state, and data fetching |
| `server/src/routes` and `server/src/services` | Resource authorization, data access, and external integrations |
| `server/src/models` | Mongoose schemas, indexes, and persisted records |
| `server/src/sockets` | Session-aware events, calls, lobby, and recording consent |
| `server/test` and `server/browser` | API and browser verification, plus isolated screenshot capture |

## Session and conversation access

~~~mermaid
sequenceDiagram
    participant C as Browser
    participant A as Relay API
    participant D as MongoDB
    C->>A: Sign in
    A->>D: Read account and create revocable session
    A-->>C: Signed bearer token and account details
    C->>A: Request conversation with bearer token
    A->>D: Check session and conversation membership
    D-->>A: Authorized resources
    A-->>C: Messages and attachments
~~~

Channel access depends on team membership and the channel's privacy rules. Direct and group conversations consult their own membership. Attachment downloads repeat the conversation check. Password reset tokens are stored as digests and consumed once. JWT signing credentials, provider secrets and SMTP credentials belong in the API environment.

## Calls and recording

~~~mermaid
sequenceDiagram
    participant H as Organizer
    participant S as Socket.io service
    participant P as Participant
    P->>S: Join an invited meeting
    S-->>H: Lobby request, when required
    H->>S: Admit participant
    S-->>P: Admission
    H->>S: Relay WebRTC offer and ICE candidates
    S->>P: Forward signaling to meeting peer
    P-->>H: WebRTC media, direct or via TURN
    H->>S: Request recording
    S-->>H: Request organizer consent
    S-->>P: Request participant consent
    H->>S: Consent
    P->>S: Consent
    S-->>H: Consent round approved
    Note over H: Organizer browser records and exports the clip
~~~

A consent withdrawal or roster change ends the recording round. WebRTC transports encrypted media, including when using a TURN relay. Relay uses a small-group mesh. The API does not upload calls or recordings.

## Deployment topology

~~~mermaid
flowchart LR
    Browser["Browser"] --> Site["Vercel static client"]
    Browser -->|"HTTPS and Socket.io"| API["Render API"]
    API --> DB[("MongoDB Atlas")]
    API --> Cloud["Authenticated Cloudinary assets"]
    API --> Mail["TLS SMTP"]
    Browser <-->|"WebRTC when relay needed"| TURN["TURN service"]
~~~

Use one backend instance while presence, meeting rooms, lobby queues, recording consent, and rate limit counters are process-local. See [README](../README.md#deployment-preparation) for configuration and [API](../API.md) for endpoint details.

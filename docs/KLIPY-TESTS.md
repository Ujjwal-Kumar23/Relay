# Relay GIF verification, 17 December 2026

Tested in feature/klipy-browser against fetched origin/main ce9e4ed. The original Relay working directory and prior KLIPY branches remain intact. Local dependencies use the existing profile-review node_modules via junction. Test suites used new random databases on loopback MongoDB. Production accounts and data were untouched.

## Backend

npm test passed all 36 cases, with no skips. Coverage included registration and existing logins, OTP validation, reset and mail quotas, profile privacy and expiry, name uniqueness, presence, membership boundaries, meetings, notifications, attachments, moderation and retention cleanup. The expanded GIF case also passed separately. It rejected an arbitrary URL, verified no proxy config route, delivered the ID to the recipient, forwarded into a group, sent a GIF reply, delivered to an independent channel member and cleared the ID on deletion. These checks used synthetic IDs. No live provider calls were made by the backend.

## Edge with the production key

Two isolated accounts exchanged GIFs in both directions between 1360px light desktop and 375px dark touch emulation. Featured, search, posts and registershare returned HTTP 200. Searches used hello and celebrate. Both sessions decoded the images, and the phone retained the conversation after reload. The expanded live test verified the next cursor as pos, the sequence of provider URLs across both pages, and the selected ID and query for each registration. No response mocks were used. This live exchange covered a personal chat. Group, reply, channel and deletion checks were API-level checks.

## Regression run

The first full npm run test:browser run with RELAY_TEST_KLIPY=live passed 14 of 16 cases. Passing coverage included OTP, clipboard images across four chat contexts, channel layout, live GIFs, Meeting Hub, priority and mentions, motion preferences, notifications, presence, reactions, independent scrolling, startup, Teams and name validation. Two failures exposed an overlapping attachment menu and toolbar wrapping at 320px. The GIF control moved after attachments and the priority button contracts on small screens. The menu, priority and live GIF reruns passed.

Lint and Vite build passed. Vite reported a large bundle warning and ignored dependency use-client directives. The preview uses seeded accounts without outgoing email. OTP was tested separately. No production deployment, paid activation or provider settings changes were made. Account-level domain controls, ad settings and billing terms were not independently verified.
The workspace and WebRTC rerun also passed, including the toolbar checks from 320px to 480px. All four targeted reruns passed. All 16 browser cases passed across the full run and reruns. A final loading-label punctuation correction was rebuilt and the preview returned HTTP 200.

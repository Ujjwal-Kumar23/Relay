# KLIPY browser integration

The owner authorized direct browser use under CSM-1816 and accepted the uncertainty about commercial terms. Leave monetization and ads off in the Partner Panel. No billing or subscription changes are required by this code.

## Configuration

Set VITE_KLIPY_API_KEY in ignored client/.env.local and rebuild with npm run build. Vite embeds this value in browser assets. Anyone can inspect and reuse it. Git exclusion prevents a source commit, not browser disclosure. No origin allowlist was confirmed in the public documentation. Ask KLIPY about per-key origin restrictions before relying on domain enforcement. Removing the variable and rebuilding hides the picker.

## Data flow

React calls the [KLIPY v2 endpoints](https://docs.klipy.com/migrate-from-tenor/register-share) directly. Featured and search use 24 results per page and pass the returned next cursor as pos. Search preserves the input. The browser requests high content filtering for discovery and ID resolution. Keep any additional keyword and regional controls in the Partner Panel. See [filtering and attribution](https://docs.klipy.com/gif-api/gifs-search-api).

Relay stores the provider ID in a normal expiring message. It validates syntax and conversation permissions. A custom client can submit a syntactically valid ID without going through the picker. Recipients request metadata directly, batching up to 20 IDs. Media loads from the original KLIPY URL. No Relay media cache, upload, proxy or metadata store is involved. Unsupported or sponsored results reject the whole response. Search and media requests disclose the browser IP to KLIPY. Share registration runs after successful sends and forwards. Failed tracking requests do not roll back a delivered message.

## Verification

Run npm test, npm run lint and npm run build. For the live browser suite set RELAY_TEST_KLIPY=live and run npm run test:browser with Edge available. This sends real queries and share registrations. Without explicit opt-in the live case skips. The backend tests use isolated databases and synthetic identifiers.

## Disable and rollback

Remove VITE_KLIPY_API_KEY from the Relay production environment and rebuild the frontend to hide the picker and disable browser lookup. Existing messages retain their IDs until normal deletion or expiry. Restore the approved variable and rebuild to re-enable. Previously loaded clients need a refresh. Removing the variable does not revoke an already published key.

For a full rollback, restore the previous Vercel deployment first. Revert the integration commit on main and redeploy the previous backend revision if needed. No database migration, account reset or message purge is required. Keep OTP, retention, hosting and database settings unchanged.

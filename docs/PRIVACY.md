# Relay data privacy and retention

When rolling retention is enabled, Relay makes chat messages and uploads unavailable 24 hours after creation by default. Editing, pinning, reacting and forwarding do not extend the original message lifetime. A forwarded copy has its own creation time. Relay cannot recover expired chat content.

The policy includes direct, group and channel messages, reactions, message-related notifications, old message read receipts, and completed instant calls created since Relay started recording their type. Old meeting records without a reliable call type and scheduled meetings are preserved. Relay keeps user accounts, credentials, profile pictures, membership, settings, teams, channels, conversation records and moderation logs outside this policy.

Atlas can remove eligible messages and notifications independently. Dependent attachment cleanup can lag while the API is offline or a provider retries. Files may also remain in storage while a live message references them. API access to expired content ends at the retention boundary. This policy covers Relay?s application records. It cannot remove copies recipients downloaded or messages already delivered by email.

Settings shows whether the policy is active. Production activation requires approval of the read-only impact report.

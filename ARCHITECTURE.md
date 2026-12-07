# Minuform architecture

The stack and MVP boundary follow the product requirements. The API shapes, synchronization protocol, timer recovery rules and billing conventions below are implementation proposals. Validate them against the release scenarios before freezing the contract.

## Runtime and repository

| Area | Proposed location | Responsibility |
| --- | --- | --- |
| macOS | `apps/desktop` | Tauri 2, Vite, React and TypeScript. Rust owns SQLite, native menu bar actions, Keychain, and lifecycle events. |
| Web and API | `apps/web` | Next.js App Router and Node.js route handlers. Web tracking and administration use the same authenticated API contract as desktop. |
| Domain | `packages/domain` | Pure TypeScript validation, duration, billing, reporting and CSV rules. |
| API contract | `packages/contracts` | Versioned OpenAPI schema, error payloads and generated clients. |
| Server | `packages/server` | Application services, authorization and PostgreSQL repositories with Drizzle migrations. |
| Design | `packages/ui` | Shared React components and Quiet Editorial tokens. Native chrome, credential flows and storage live in platform adapters. |

Use PostgreSQL as the cloud authority and an account-scoped SQLite database for desktop state. Rust serializes local timer mutations and atomically persists timer journals and outbox records. Its command interface serves both desktop surfaces. Keep money rules in the shared TypeScript domain and use identical contract fixtures for timer transitions across Rust and TypeScript.

Deploy the Next.js app and API on Vercel using standard Node.js handlers and a pooled connection to independently hosted PostgreSQL. The same app can run as a standalone Next.js Node service or container. Apply migrations once per release in CI or a deploy job, with backwards-compatible changes during rollouts. Use environment-supplied public origin, database URL, Google client configuration, and session secrets. Keep durable jobs and state in PostgreSQL or an explicitly provisioned worker. Keep desktop SQLite migrations versioned and transactional.

## Identity and security

First launch requires Sign in with Google and creates one personal workspace transactionally. Map verified provider issuer and subject to user IDs. Mac and web share one Google OAuth client per environment. Verify with an actual cross-platform account before release. Treat an identity mismatch as a failed cross-platform acceptance check.

Use a browser-mediated Google flow for desktop. The hosted callback verifies the Google response and exchanges it for a short-lived, single-use app code bound to the desktop verifier and original login attempt. Return by a registered app callback and complete the exchange over HTTPS. Validate state, nonce, token signature, issuer, audience and expiry. Web uses secure HttpOnly cookies with CSRF protection for mutations. Desktop stores refresh credentials in Keychain and uses short-lived access tokens. Rotate refresh credentials and revoke them upon sign-out. Expired connectivity or access tokens leave local tracking available for the already initialized account, while syncing requires reauthentication. On account switch, isolate databases. Surface unsynced work before destructive local data removal.

Authorize each request by workspace membership and validate all nested relationships on the server. Keep credentials, work descriptions and monetary details out of logs. Audit sensitive changes, including corrections to finalized records where supported. Document data deletion, backups and restore verification.

## Records and invariants

| Record | Core fields or constraints |
| --- | --- |
| User, Identity, Workspace | Provider identity unique per issuer and subject. One personal workspace per MVP user. |
| Client, Project, Task | Project may stand alone or reference a client. Entry requires a project and may reference a task within it. Archive preserves history and hides items from new-work selectors. |
| Rate | Effective time, integer minor units per hour and ISO currency. Project rates override optional workspace defaults. |
| Timer Session | Owner, project, task, description, state, UTC timestamps and closed work segments. Online uniqueness per user for running or paused sessions. |
| Time Entry | Workspace, category IDs, UTC start/end, integer duration, billable flag, snapped rate/currency, timestamps, version and optional finalized state. Unique originating timer ID. |
| Sync change, outbox, audit | Per-workspace ordered revisions, tombstones, stable mutation IDs, and before/after metadata for audited changes. |

Use UUIDs generated on either client and UTC instants. Use an IANA workspace timezone for dates, reporting boundaries and presentation. Preserve descriptive labels on export through joins to archived records. Keep one editable record per completed session, with its segments available for duration calculation and reporting.

## Timer and synchronization

- Start opens a segment, pause closes it, resume opens another and stop closes any open segment and commits one entry. Switching projects explicitly stops the current session and starts the next in one transaction. Window and menu bar consume the same persisted timer state. An idempotent stop returns the existing entry.
- Display elapsed time from a persisted start and a monotonic sample within an uninterrupted process. Rebuild from stored instants after restart or wake. Initial rule counts sleep for an open segment until the user pauses or stops. If timestamps become inconsistent, preserve the journal and surface recovery with an editable end time. Paused intervals contribute zero.
- Persist desktop mutations and outbox events together. Assign each a stable ID and base version. Push in dependency order and record the server result by workspace and mutation ID in the same transaction as the write. Retry timeouts with the same ID. Pull remote changes by an opaque cursor, including deletions. Apply a page and advance the cursor atomically. Use a consistent bootstrap snapshot and watermark for first sync or expired cursor recovery, then overlay pending local work.
- Compare record versions on updates. Retain the local operation and server version when material fields conflict. Present both versions and an explicit resolution path. A pending local delete conflicting with a remote edit needs the same treatment.
- An offline start is provisional. The server grants the active slot to the first valid start it accepts. If another device already owns the slot, retain offline segments as a conflict draft. Let the user review, trim or discard overlapping time, or save a valid interval. Keep unrelated outbox work syncing. Expose pending, synced, offline, conflict and reauthentication status.

## Versioned API

Use `/api/v1` for workspace data. Provide client/project/task and rate CRUD, entry CRUD with filters and pagination, timer state and explicit `start`, `pause`, `resume`, `stop` and `switch` commands, reports, CSV, and `sync/bootstrap`, `sync/push`, `sync/pull`. Use resource versions on mutable records and idempotency keys for timer commands and retried creates. Return typed validation, authorization and conflict errors. Treat a report and its export as queries over the same filter and calculation pipeline. Keep agents behind the same service authorization when introduced.

## Billing and CSV

- Snap the effective hourly rate and currency at the first work instant or manual entry start. Preserve snapshots across project rate changes and routine entry edits. Show an explicit preview if a user requests repricing or moves an entry to a project with a different rate. Mark billable entries without a rate as unrated and show them separately.
- Store elapsed duration in integer milliseconds and money in integer minor units. Calculate each ledger row as `duration_ms × minor_units_per_hour / 3600000`, with exact intermediate arithmetic and half-up rounding to the nearest minor unit. Assign report and export dates per work segment in the workspace timezone. Partition midnight-spanning entries into daily slices and allocate cents by largest remainder, breaking ties by date, so slices sum to the rounded entry amount. Sum by currency and keep tracked and billable time separate. Exclude the active timer from finalized report data.
- Export one row per included entry and workspace-local date. Use UTF-8, a header row, comma delimiters, proper quoting and spreadsheet formula neutralization for text. Include local date, client, project, task, description, first start and last end of the included segments in ISO 8601 with offsets, paused time excluded from duration, decimal hours, billable status, hourly rate, currency and calculated amount. Include exact duration in milliseconds for reconciliation. Use decimal hours for display and the calculated amount column for currency totals. History, reports and CSV use consistent date boundaries and daylight-saving rules.
- Keep financial totals labeled as estimates. Invoice and payment processing are outside the MVP. Respect the edit rules for historical finalized records whenever those states are present.

## Build and verify

1. Establish workspace, shared contracts, domain fixtures and migrations. Verify Google identity on both surfaces and test isolation across accounts.
2. Ship one vertical slice from project creation through timer stop and History. Add the native menu bar, restart recovery, SQLite outbox and web readback.
3. Add editing, conflict resolution, rates, reporting and CSV. Test replay, concurrent starts, sleep and clock changes, stale updates, archived projects, timezone transitions, mixed currencies and export totals.
4. Verify the PRD acceptance flow in a notarized or App Store candidate and the deployed web build. Confirm VoiceOver, keyboard, light and dark, and narrow-width behavior.
5. Later add an opt-in server-side OpenAI Agents SDK reviewer that produces proposals. Use scoped, authenticated MCP tools for reads and proposals, user approval before writes, audit logs and minimal tracing. Package supported workflows, MCP configuration and permissions in the future Agent Plugin.

Decide the PostgreSQL host, macOS distribution channel and any billing increment policy during the initial build. The proposed billing baseline uses exact elapsed time.

## Google sign-in setup

MF-24 uses Google OpenID Connect with the authorization code flow and PKCE. Register a Google OAuth **Web application** client and set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on the web server. The app requests only the `openid` scope. The desktop Keychain entry is scoped to the API origin. The Mac saves a random refresh operation secret before sending each rotation request. A retry of that operation recovers its current replacement credentials. A different operation using the consumed token revokes the session.

- For local development, set `MINUFORM_PUBLIC_ORIGIN=http://localhost:3000` on the Next.js server and in the native debug build environment. Register `http://localhost:3000/api/v1/auth/google/callback` exactly and open the web app at `localhost:3000`. Run the existing PostgreSQL migrations before testing. Build the Mac debug bundle with the same origin using the command below.
- For deployed testing, use the HTTPS origin and register its corresponding callback. Use one client ID for both surfaces. Configure the test account in the Google project as needed and verify both surfaces resolve to the same workspace.

## Deferred Sign in with Apple setup

MF-03 is deferred. Apple provider code and artwork are retained. The app currently exposes Google sign-in.

MF-03 uses `openid-client` for the Apple authorization-code exchange and ID token verification, and `jose` to sign the short-lived Apple client secret. Both web and browser-mediated macOS sign-in use one Services ID and one hosted Apple callback per environment. Only the verified issuer and subject identify a user. Relay email and other provider profile data are unnecessary for provisioning and are not persisted. A mismatch during Mac reauthentication requires the existing Apple account or an explicit account switch. Account linking is outside the personal-use MVP.

Register the staging HTTPS domain and `https://<staging-host>/api/v1/auth/apple/callback` on the Apple Services ID associated with Minuform’s primary App ID. Configure `MINUFORM_PUBLIC_ORIGIN` as the exact HTTPS origin without a trailing slash, `APPLE_CLIENT_ID` as the Services ID, and `APPLE_TEAM_ID`, `APPLE_KEY_ID`, and `APPLE_PRIVATE_KEY` on the server. Keep the Apple key in the deployment secret store. Set `DATABASE_URL` on the server and use `DATABASE_URL_UNPOOLED` for migrations. Pass only `MINUFORM_PUBLIC_ORIGIN` to the native build. The macOS app bundle registers the `minuform` URL scheme. For a local staging test build, run `npm run tauri -w @minuform/desktop -- build --debug --bundles app --config '{"bundle":{"active":true}}'` with the staging origin in the build environment.

The callback checks a ten-minute browser-bound state and nonce. The hosted handoff links back to the app with a one-minute code. Rust exchanges it using the original verifier. Web sessions last seven days, desktop access tokens ten minutes, and desktop refresh sessions thirty days. Refresh rotates the refresh credential and invalidates the previous access token. Replaying a used refresh credential revokes that desktop session. Sign-out revokes the current session. An initialized Mac keeps its account context when connectivity or credentials expire, while confirmed revocation requires reauthentication. Native auth leaves account data storage untouched. The timer journal and outbox are delivered in MF-06.

On staging, complete Mac and web sign-in with the same Apple account using Hide My Email and verify they resolve to the same user and workspace. Use a second Apple account to confirm isolation. Exercise cancel, callback expiry, repeated code exchange, ordinary offline expiry, and confirmed revocation. Repeat the real-account smoke test against the production callback during release verification.

## Settings and account deletion

Timezone and preferred currency belong to the personal workspace. The preferred currency pre-fills new rate fields. A catalog revision sets the optional default hourly rate for future work, preserving the currency and rate captured by existing entries. Appearance is local to each browser or Mac. The elapsed menu-bar setting is local to the Mac and both webviews read the same preference.

Settings exports a versioned JSON snapshot of synced tracking data. The Mac also exports its local journal, including pending mutations and recovery drafts, to a new private file in Downloads. The local export works with the offline account context. Sign-out revokes the current session and preserves the account-scoped SQLite journal so signing back in with the same account can resume synchronization. Other accounts use separate journals.

Stop tracking, sync or export work from every Mac, and download the synced export before deleting an account. Deletion blocks while a synced timer is active. The Mac also checks its local timer, outbox, and recovery drafts before sending the deletion request. Web deletion can only check synced state. One PostgreSQL transaction removes the account's workspace, tracking data, catalog, Minuform identity, and all session and refresh credentials. Signing in again creates a fresh workspace. Local Mac files and exports persist until removed on their respective devices. The app preserves offline files even when a session is revoked or the hosted account is deleted.

Database backups can retain deleted data until they expire under the hosting environment's configured retention. Operators must record that retention for each deployment and account for post-backup deletions before a restore returns to service. Account deletion covers Minuform data and permits continued use of the Google account.

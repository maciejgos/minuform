# Minuform product backlog

The first release should replace a consultant’s manual tracker for a full billing period. The path runs from Google sign-in and the first project to recording on macOS, recovering offline work, reviewing it on web, and exporting an accurate monthly timesheet.

The shared shell, workspace packages, and CI are already scaffolded. P0 covers the personal-use MVP, P1 covers the later optional reviewer, and P2 covers ecosystem and hardware exploration. Dependencies identify the work each ticket needs before its acceptance checks can pass. Proposed contracts, billing conventions, and distribution choices remain subject to the release scenarios.

- [Product requirements](Product%20Requirements%20Document.md)
- [Architecture](../ARCHITECTURE.md)
- [Quiet Editorial design system](../design/DESIGN_SYSTEM.md) · [Screen specifications](../design/SCREEN_SPECIFICATIONS.md) · [Mockup gallery](../design/mockups/)
- [GitHub issue tracker](https://github.com/maciejgos/minuform/issues)

## Visual acceptance for every screen

Review actual captures beside the named mockups. Preserve the visual hierarchy, geometry, spacing rhythm, fine rules, and purposeful coral accent. Use the design system for production colors, legibility, brand assets, and native conventions. The gallery includes exploratory ornament, sample metrics, and inconsistent wordmarks. Use the block-and-half-disc mark, lowercase wordmark, and approved product scope.

Check light and dark, representative wide and narrow layouts, real and empty data, keyboard and visible focus, VoiceOver, text scaling, and reduced motion where relevant. Match native window and menu-bar behavior on macOS. Web keeps the same visual language with browser-appropriate framing. First-project onboarding, the editor, Projects, and Settings use the screen specs and adjacent approved references because they have no dedicated PNG.

## First usable tracking flow

### MF-01 · Build the Quiet Editorial application shell

**GitHub** [#1](https://github.com/maciejgos/minuform/issues/1)

**Priority** P0 · **Depends on** none · **Source** PRD §§8–9, FR-06–08

- [ ] Replace the placeholder with shared semantic tokens, the canonical brand, system typography, and Today, History, and Reports navigation. Keep workspace, Projects, and Settings contextual.
- [ ] Carry the light and dark Today references’ sidebar, page insets, vertical rhythm, and neutral selection into web and macOS. Use native Mac chrome and a compact, labeled navigation layout on narrow widths.
- [ ] Capture both themes and a narrow layout. Check contrast, keyboard focus, VoiceOver labels, text scaling, and tabular figures.

**Design** [Today light](../design/mockups/Minuform%20Today%20-%20Light.png) · [Today dark](../design/mockups/Minuform%20Today%20-%20Dark.png)

### MF-02 · Validate the v1 contracts and establish workspace persistence

**GitHub** [#2](https://github.com/maciejgos/minuform/issues/2)

**Priority** P0 · **Depends on** none · **Source** PRD §§10–14, 17–18, FR-04, FR-09–10

- [ ] Walk the proposed timer, sync, billing, and CSV boundaries through restart and sleep, parallel and offline starts, a stale entry edit, and a real or representative month close. Record decisions, including exact elapsed time versus any billing increment policy, before freezing the affected contract.
- [ ] Establish versioned OpenAPI conventions, typed errors, stable IDs, record versions, idempotency, Drizzle migrations, and workspace-scoped PostgreSQL access. Keep services and pure rules in their designated packages.
- [ ] Select independent PostgreSQL hosting. Verify clean migrations, pooled connectivity, cross-workspace isolation, and a portable Node deployment path.

### MF-24 · Sign in with the same Google account on Mac and web

**GitHub** [#27](https://github.com/maciejgos/minuform/issues/27)

**Priority** P0 · **Depends on** MF-02 · **Source** PRD FR-01, FR-11, §12

- [ ] Verify Google tokens server-side and provision one workspace per verified issuer and subject.
- [ ] Share secure web sessions and the native verifier-bound exchange and Keychain flow. Keep Apple sign-in hidden until MF-03 resumes.
- [ ] Verify the same real account across Mac and web, cancellation, expiry, replay, revocation, and isolation.

### MF-03 · Sign in with the same Apple account on Mac and web

**GitHub** [#3](https://github.com/maciejgos/minuform/issues/3)

**Priority** Later · **Depends on** MF-02 · **Source** PRD FR-01, FR-11, §12

- [ ] Choose and document the Apple integration. Verify provider tokens server-side, map immutable issuer/subject to an identity, and create the personal workspace transactionally. Support Apple private relay.
- [ ] Implement secure web cookies and CSRF protections, plus the desktop browser flow with a short-lived, verifier-bound, single-use app code and rotated refresh credentials stored in Keychain.
- [ ] Verify with one real Apple account across both surfaces. Cover canceled and expired flows, replay, revocation, and account isolation. An initialized Mac can keep tracking offline when the session expires.

### MF-04 · Organize clients, projects, and optional tasks

**GitHub** [#4](https://github.com/maciejgos/minuform/issues/4)

**Priority** P0 · **Depends on** MF-01, MF-02, MF-24 · **Source** PRD FR-03, FR-09

- [ ] Provide contextual client/project management with create, edit, search, and archive. A project may stand alone, have a description and optional rate/currency, and set default billable behavior. Tasks remain optional and belong to the selected project.
- [ ] Verify archive and restore, including inherited archive status, and resolve the client, project, task, billable default, and rate in effect at a supplied work start. Keep stable catalog IDs and revisions. The server validates ownership and nesting, rejects stale writes, and safely replays creates.
- [ ] Follow the Projects screen spec and History’s quiet list hierarchy. Verify standalone, client-linked, unrated, and archived catalog items on Mac and web.

MF-06 and MF-07 enforce archive eligibility on new starts and in pickers while allowing existing sessions to finish. MF-09 validates backdated entries against the catalog at the work start. MF-10 verifies archived history across web and Mac and displays current names for the original linked records. MF-13 preserves offline sessions started after archive for reassignment. MF-15 persists the start-time billing snapshot for reporting and export.

**Design** [History list reference](../design/mockups/Minuform%20History.png)

### MF-05 · Take a new user from welcome to the first project

**GitHub** [#5](https://github.com/maciejgos/minuform/issues/5)

**Priority** P0 · **Depends on** MF-01, MF-24, MF-04 · **Source** PRD FR-01–02, §15

- [ ] Reproduce the welcome reference’s split composition, restrained geometry, and clear action. Use the canonical brand and official Google control. Stack gracefully at narrow widths and handle pending, canceled, and retry states.
- [ ] Route new users through a short first-project form with optional client, currency, and rate. Preserve input on failure. Returning users go directly to Today.
- [ ] Verify new and returning users land in Today with the correct workspace and project. MF-19 verifies the full first-timer journey and its one-minute target.

**Design** [Welcome screen](../design/mockups/Minuform%20Welcome%20Screen.png) · [Calm tracking composition](../design/mockups/Minuform%20Calm%20Time%20Tracking%20UI.png)

### MF-06 · Make timer transitions atomic and recoverable

**GitHub** [#6](https://github.com/maciejgos/minuform/issues/6)

**Priority** P0 · **Depends on** MF-02, MF-24, MF-04 · **Source** PRD FR-04, §§11, 13

- [ ] Implement start, pause, resume, stop, and atomic project switch with work segments, one authoritative online slot per user, and idempotent completion. Replaying stop returns the same entry.
- [ ] Persist desktop mutations in account-scoped SQLite through Rust. Rebuild elapsed from persisted state after restart or wake, exclude paused time, and preserve the journal with editable recovery for inconsistent clocks.
- [ ] Use common Rust and TypeScript transition fixtures. Verify concurrent online starts, overlapping intervals, restart, sleep, clock changes, and repeated completion. Exercise authorized web commands and desktop Tauri commands.

### MF-07 · Make Today the fastest way to start tracking

**GitHub** [#7](https://github.com/maciejgos/minuform/issues/7)

**Priority** P0 · **Depends on** MF-01, MF-06 · **Source** PRD FR-04, FR-06, §§9, 15

- [ ] Match the references’ oversized timer, date/title, project context, chronological rows, fine dividers, and summary rail. Provide the Today summary presentation for tracked time, billable time, and estimated value. MF-15 connects authoritative ledger values.
- [ ] Start a familiar project in one primary action. Support project and optional task selection, description, pause, resume, stop, and switch, with explicit idle, first-day, running, paused, and offline states.
- [ ] Keep timer ticks quiet for assistive technology. Preserve labels and core actions when the summary stacks. Verify a stopped session appears in Today. MF-09 connects Add entry and edit.

**Design** [Today light](../design/mockups/Minuform%20Today%20-%20Light.png) · [Today dark](../design/mockups/Minuform%20Today%20-%20Dark.png)

### MF-08 · Bring tracking to the native macOS menu bar

**GitHub** [#9](https://github.com/maciejgos/minuform/issues/9)

**Priority** P0 · **Depends on** MF-06, MF-07, MF-09 · **Source** PRD FR-05, FR-11

- [ ] Use the monochrome mark in the native status item, with optional elapsed display. Reproduce the compact popover’s state, timer, project and note hierarchy, primary controls, and separated action rows.
- [ ] Start, pause, resume, stop, switch recent projects, add an entry via MF-09, and open the main window. Preserve one journal and one timer between both surfaces.
- [ ] Verify opening, dismissal, focus return, keyboard access, visibility preference, and state agreement on actual macOS in both appearances.

**Design** [Timer popover](../design/mockups/Minuform%20Timer%20Popover.png) · [Calm tracking composition](../design/mockups/Minuform%20Calm%20Time%20Tracking%20UI.png)

### MF-09 · Add and correct time entries with one shared editor

**GitHub** [#8](https://github.com/maciejgos/minuform/issues/8)

**Priority** P0 · **Depends on** MF-06, MF-07 · **Source** PRD FR-04, FR-06–07, FR-09

- [ ] Add, edit, and where permitted delete through a shared editor. Connect Add entry and row editing in Today. Use a detail panel at wide widths and a focused full-width view when narrow. Return focus and retain typed data after validation or save failures.
- [ ] Validate intervals, overlaps, ambiguous local times, workspace relationships, and record versions. Show duration and billable state. MF-15 connects the rate/value preview. Protect finalized entries and confirm destructive changes.
- [ ] Verify manual add, correction during active tracking, stale or locked record behavior, and the common manual entry flow completing within 15 seconds.

**Design** [History row context](../design/mockups/Minuform%20History.png)

### MF-10 · Find and correct older work in History

**GitHub** [#10](https://github.com/maciejgos/minuform/issues/10)

**Priority** P0 · **Depends on** MF-07, MF-09 · **Source** PRD FR-07, §§8–9

- [ ] Match the reference’s filter row, date groupings, contextual metadata, and right-aligned durations. Browse in workspace-local dates and search descriptions, clients, and projects, with date, project, and billable filters.
- [ ] Open the shared editor while preserving filters and selection. Show empty results and finalized labels at regular and narrow widths. MF-13 adds pending and conflict indicators.
- [ ] Verify an older entry can be found and corrected while the current timer continues unchanged.

**Design** [History](../design/mockups/Minuform%20History.png)

## Offline and cross-device reliability

### MF-11 · Keep desktop tracking and entry edits durable offline

**GitHub** [#11](https://github.com/maciejgos/minuform/issues/11)

**Priority** P0 · **Depends on** MF-06, MF-09 · **Source** PRD FR-04, §§11, 13

- [ ] Cache the workspace data needed for tracking on an initialized Mac. Atomically persist local journal and entry mutations with stable outbox IDs and base versions. Preserve pending text and operations across restart.
- [ ] Verify disconnected starts, pause/resume, stop, manual edits, and restart from both desktop surfaces. Simulate a write failure and confirm local changes and outbox records roll back together.

### MF-12 · Sync durable work between Mac and web

**GitHub** [#12](https://github.com/maciejgos/minuform/issues/12)

**Priority** P0 · **Depends on** MF-02, MF-11 · **Source** PRD FR-04, §§11, 13, 18

- [ ] Implement workspace-scoped bootstrap with snapshot/watermark, dependency-ordered push, and cursor-based pull with tombstones. Persist server idempotency results with writes and apply pull pages and their cursors atomically.
- [ ] Verify reconnect and web readback, retry after a lost response, expired cursor recovery with pending work, deletions, and workspace isolation.

### MF-13 · Help users resolve sync conflicts without losing time

**GitHub** [#13](https://github.com/maciejgos/minuform/issues/13)

**Priority** P0 · **Depends on** MF-10, MF-12 · **Source** PRD FR-04, FR-07, §11

- [ ] Preserve both versions for material conflicts and stale delete/edit races. An offline start that loses the active slot becomes a visible draft. Let the user review, trim, save a valid interval, or discard explicitly.
- [ ] Keep unrelated work syncing. Communicate pending, synced, offline, conflict, and reauthentication states in Today, History, and the menu bar where relevant. Distinguish local acceptance from server confirmation.
- [ ] Verify web and desktop simultaneous starts and overlapping offline work. Confirm the draft survives restart and users can recover it without a silent overwrite.

**Design** [Today light](../design/mockups/Minuform%20Today%20-%20Light.png) · [History](../design/mockups/Minuform%20History.png) · [Timer popover](../design/mockups/Minuform%20Timer%20Popover.png)

## Billing, reports, and release

### MF-14 · Manage workspace and account preferences

**GitHub** [#15](https://github.com/maciejgos/minuform/issues/15)

**Priority** P0 · **Depends on** MF-01, MF-24, MF-08, MF-12, MF-15 · **Source** PRD FR-05, FR-11, §12

- [ ] Group account, timezone, currency and hourly-rate defaults, system/light/dark, and menu-bar display preferences. Apply workspace settings consistently and keep native-only controls on macOS.
- [ ] Provide data export, session management, sign-out, and confirmed account deletion. Revoke credentials, protect pending local work, and document deletion and backup semantics.
- [ ] Verify timezone propagation, appearance persistence, revocation, and account switching with pending work. Use the Settings screen spec and the app shell’s typography and spacing.

### MF-15 · Preserve historical rates and calculate exact billable value

**GitHub** [#14](https://github.com/maciejgos/minuform/issues/14)

**Priority** P0 · **Depends on** MF-02, MF-04, MF-06 · **Source** PRD FR-06, FR-08–10, §§11, 13

- [ ] Implement current and historical project rates, optional workspace defaults, and snapshotted rates at the first work instant. Support PLN/EUR/USD, billable and non-billable state, unrated work, and explicit repricing previews.
- [ ] Build a shared ledger over integer milliseconds and minor units. Apply the validated rounding convention, split work across local dates, and allocate rounded cents across slices so totals reconcile. Keep currency groups distinct.
- [ ] Verify rate changes, archived projects, midnight and DST, pause segments, mixed currencies, unrated work, and finalized entry protections. Wire the ledger into the Today summary and entry editor. Reports and CSV consume it in MF-16 and MF-17.

### MF-16 · Turn recorded work into a clear Reports view

**GitHub** [#16](https://github.com/maciejgos/minuform/issues/16)

**Priority** P0 · **Depends on** MF-01, MF-15 · **Source** PRD FR-08, §§8–9

- [ ] Match the reference’s filter row, three headline metrics, fine rules, chart, and project breakdown. Support date ranges, client/project filters, daily/weekly trends, and client/project breakdowns.
- [ ] Make tracked and billable time distinct. Show estimated value per currency and distinguish unrated entries. Provide accessible numeric data alongside charts and a useful empty period.
- [ ] Verify a monthly client view against known ledger fixtures. Reserve the mockup’s prominent export placement for the working action in MF-17.

**Design** [Reports](../design/mockups/Minuform%20Reports.png)

### MF-17 · Export a monthly CSV that reconciles with Reports

**GitHub** [#17](https://github.com/maciejgos/minuform/issues/17)

**Priority** P0 · **Depends on** MF-15, MF-16 · **Source** PRD FR-08, FR-10, §§13, 18

- [ ] Export the same filtered ledger as Reports. Include UTF-8 headers, one row per included entry and local date, client/project/task and description, ISO timestamps with offsets, decimal hours, exact milliseconds, billable status, hourly rate, currency, and amount.
- [ ] Quote text and neutralize spreadsheet formulas. Document date boundaries, pause gaps, exact duration, and rounding.
- [ ] Connect Export CSV at the placement defined in Reports. Verify a representative month across timezones, currencies, and archived records. Exact durations and calculated amounts must reconcile with Reports. Verify empty and failed downloads.

**Design** [Reports export action](../design/mockups/Minuform%20Reports.png)

### MF-18 · Prepare deployable web and macOS release candidates

**GitHub** [#18](https://github.com/maciejgos/minuform/issues/18)

**Priority** P0 · **Depends on** MF-02, MF-24, MF-12, MF-14 · **Source** PRD §§10, 12–13, 17–18

- [ ] Choose App Store or notarized direct distribution, finalize the bundle identifier, and exercise signing, packaging, and Google callback registration in an installable candidate.
- [ ] Deploy the web/API with secure environment configuration, independent PostgreSQL, migration execution, and backup/restore verification. Document how to run the same application on a compatible Node host.
- [ ] Resolve or document launch dependencies for name/domain clearance and hosted-service terms or privacy disclosures as appropriate to the initial distribution.

### MF-19 · Verify the complete personal-use release

**GitHub** [#19](https://github.com/maciejgos/minuform/issues/19)

**Priority** P0 · **Depends on** MF-05, MF-08, MF-10, MF-13, MF-14, MF-17, MF-18 · **Source** PRD §§9, 13, 15, 18

- [ ] Run one account from Google sign-in through a rated project, Mac window and menu-bar tracking, offline restart, cross-device reconciliation, historical correction, reports, and monthly CSV on actual release candidates.
- [ ] Compare screenshots against the welcome, Today light/dark, History, Reports, and popover references. Check keyboard shortcuts, VoiceOver, contrast, reduced motion, text scaling, and narrow layouts on critical flows.
- [ ] Check first-use and manual-entry timings, retry and conflict coverage, and a representative billing period. Capture acceptance evidence and resolve any data-loss, billing, or critical usability defects before release.

## Later exploration

### MF-20 · Explore an optional Timesheet Reviewer

**GitHub** [#20](https://github.com/maciejgos/minuform/issues/20)

**Priority** P1 · **Depends on** MF-19 · **Source** PRD FR-12

- [ ] Define an opt-in reviewer for weekly summaries, gap detection, and proposed corrections with a quiet review pane, minimal data sent to providers, and explicit consent.
- [ ] Prototype preview, approval, dismissal, and stale-proposal handling through authorized, audited application services. Verify that agent output cannot directly change finalized or invoiced records.

### MF-21 · Explore scoped REST and MCP access for agents

**GitHub** [#21](https://github.com/maciejgos/minuform/issues/21)

**Priority** P2 · **Depends on** MF-19 · **Source** PRD FR-13

- [ ] Define authenticated, rate-limited access for supported reads, entry proposals, reports, and CSV. Enforce ownership, scope, and human approval at the existing service boundary.
- [ ] Document and verify the supported API and MCP surface before distribution.

### MF-22 · Package portable Minuform agent workflows

**GitHub** [#22](https://github.com/maciejgos/minuform/issues/22)

**Priority** P2 · **Depends on** MF-21 · **Source** PRD FR-14

- [ ] Explore an Agent Plugin package with metadata, workflow skills, MCP configuration, and clear permissions. Validate onboarding and least-privilege use in a supported external client.

### MF-23 · Explore voice and the Minuform Companion concept

**GitHub** [#23](https://github.com/maciejgos/minuform/issues/23)

**Priority** P2 · **Depends on** MF-19 · **Source** README roadmap, PRD §16

- [ ] Use the Companion board to test whether voice or one-touch desk interactions meaningfully reduce tracking friction. Record feedback on control affordances, status feedback, and privacy before committing to a prototype.

**Design** [Companion product design board](../design/mockups/Minuform%20Companion%20Product%20Design%20Board.png)

# Minuform
**Product Requirements Document — Codex handoff**

**Tagline:** Time, in good form.  
**Status:** Draft for product definition  
**Initial platforms:** macOS and Web  
**Original target:** January 2027 for personal use  
**Product type:** Personal time tracking and revenue insights

---

## 1. Executive summary

Minuform is a beautifully simple time-tracking application designed for independent professionals, consultants, freelancers, and engineers.

It provides effortless time capture, straightforward project organization, billable-hour visibility, and accurate exports in a carefully crafted macOS and web experience.

Minuform combines Bauhaus-inspired functional design principles with the conventions of modern Apple software.

AI functionality is optional. The core product must remain completely usable without artificial intelligence, external agents, or integrations.

The long-term vision is an API-first, agent-extensible productivity application that remains simple for everyday users.

## 2. Problem statement

Hourly billing creates a practical need to maintain reliable records of work.

Existing solutions can create unnecessary friction through complex navigation, team-oriented features, configuration-heavy workflows, or interfaces optimized for administrative reporting rather than daily use.

Users need to:

- Start and stop tracking quickly.
- Associate work with clients and projects.
- Understand time spent and its monetary value.
- Review and correct entries.
- Prepare accurate timesheets.
- Work uninterrupted, including without connectivity.
- Access the same information on macOS and the web.

Minuform should solve these problems with as little interaction as possible.

## 3. Product vision

**Make tracking time feel effortless, and understanding its value feel natural.**

Minuform should become a quiet companion to a professional's working day.

It is not a project management suite, employee monitoring platform, AI chat application, or full accounting system.

### Product principles

1. **Simplicity above feature count.** Every capability must justify its presence.
2. **Form follows function.** Visual design increases usability.
3. **Mac-first craftsmanship.** The desktop application should feel at home on macOS.
4. **Web parity.** Core tracking, history, reports, and settings must also work in the browser.
5. **Reliability before intelligence.** Accurate records take priority over AI capabilities.
6. **Privacy by default.** Personal and financial information must remain protected.
7. **Human-controlled automation.** Agents may propose actions, but users control financial records.
8. **Portability.** No required dependency on a single hosting vendor.

## 4. Target audience

### Primary persona: Independent consultant

A self-employed professional who bills clients by the hour and needs a reliable monthly timesheet.

Needs: rapid time entry, clear project categorization, hourly rates, monthly summaries, and CSV export.

### Secondary persona: Independent engineer

A software engineer managing several professional or personal projects.

Needs: quick switching between projects, visibility into time allocation, and optional developer-agent integrations.

### Future persona: Small professional studio

A small team requiring shared clients, projects, and basic reporting.

Multi-user collaboration is explicitly outside the MVP.

## 5. Jobs to be done

- When beginning a work session, I want to start a timer immediately.
- When switching context, I want to change projects without complicated navigation.
- When I forget to track an activity, I want to add it manually.
- When reviewing my day, I want to understand where my time went.
- When preparing an invoice, I want a trustworthy summary of billable hours.
- When working offline, I want to continue tracking without losing information.
- When using an AI agent, I want assistance with reviewing records without unauthorized changes.

## 6. MVP feature requirements

### FR-01 — Authentication

**Priority: P0**

- Sign in with Google is the initial authentication provider.
- Authentication is available on macOS and the web.
- Both platforms use the same user identity.
- Sessions persist securely.
- Users can sign out and revoke sessions.
- Sign in with Apple is deferred to MF-03.
- Application identities are associated with immutable provider identifiers rather than email alone.

**Acceptance criteria:** A user can sign in to both applications with the same Google account and access the same workspace.

### FR-02 — Onboarding

**Priority: P0**

The first-run experience contains three stages:

1. Sign in with Google.
2. Create a first project, optionally providing a client and hourly rate.
3. Begin tracking.

The system creates a personal workspace automatically.

**Acceptance criteria:** A new user can start their first timer without configuring advanced settings.

### FR-03 — Clients and projects

**Priority: P0**

- Create, edit, archive, and search clients.
- Create projects associated with clients or independently.
- Set a project description, currency, and optional hourly rate.
- Define default billable behavior.
- Archive completed projects while preserving historical entries.
- Tasks are optional and must never be required to track time.

**Acceptance criteria:** A user can create a project, associate it with a client, and track work against it.

### FR-04 — Time tracking

**Priority: P0**

- Start, pause, resume, and stop sessions.
- Select a project and optionally a task.
- Add a description.
- Add manual time entries.
- Edit existing entries.
- Show currently elapsed time.
- Prevent accidental duplicate or overlapping sessions.
- Recover correctly after application restarts or system sleep.
- Maintain one authoritative active timer per user.
- Preserve valid offline work and reconcile it safely when connectivity returns.

**Acceptance criteria:** A running timer survives an application restart without losing or double-counting elapsed time. Offline edits synchronize safely.

### FR-05 — macOS menu bar

**Priority: P0**

- Display an active timer indicator.
- Show elapsed time and active project.
- Start, pause, or stop the timer.
- Switch to a recent project.
- Open the main application.
- Optionally hide elapsed time in the menu bar for a more discreet interface.

**Acceptance criteria:** Common tracking operations are possible without opening the main application window.

### FR-06 — Today

**Priority: P0**

The Today screen contains:

- Current timer.
- Project selector.
- Description field.
- Start/stop control.
- Chronological list of today's entries.
- Total tracked hours.
- Total billable hours.
- Estimated earned value.

Users can edit entries directly from this screen.

**Acceptance criteria:** A user can track, review, and correct the current day without leaving Today.

### FR-07 — History

**Priority: P0**

- Browse entries by date.
- Search descriptions, clients, and projects.
- Filter by date, project, and billable status.
- Edit or remove entries.
- Add missed work.
- Clearly indicate entries that are locked or finalized.

**Acceptance criteria:** A user can locate and correct an older entry without disrupting current tracking.

### FR-08 — Reports

**Priority: P0**

- Select a date range.
- View total tracked and billable time.
- View monetary value based on applicable rates.
- Break down hours by client and project.
- See simple daily or weekly trends.
- Export selected records to CSV.
- Distinguish estimated revenue from approved or invoiced revenue.

**Acceptance criteria:** A user can calculate monthly billable hours and export a complete, correctly formatted dataset.

### FR-09 — Billing and rates

**Priority: P0**

- Support hourly rates per project.
- Support currencies, initially including PLN, EUR, and USD.
- Preserve historical rate values when rates change.
- Store monetary amounts without floating-point rounding errors.
- Support billable and non-billable entries.
- Separate tracked, billable, approved, and invoiced states where applicable.

Invoice generation and payment processing are excluded from the MVP.

### FR-10 — CSV export

**Priority: P0**

The initial CSV format includes:

- Date.
- Client.
- Project.
- Task, when applicable.
- Description.
- Start time.
- End time.
- Duration in hours.
- Billable status.
- Hourly rate.
- Currency.
- Calculated amount.

CSV files should use UTF-8 and safe spreadsheet-compatible formatting. Formula-like text must be escaped to prevent spreadsheet formula injection.

Export CSV uses the dates, client and project applied in Reports. Both dates are inclusive in the workspace timezone. An entry spanning midnight contributes a row to each local date on which work occurred. The timestamps show the first start and last end on that date, with UTC offsets. They can span pauses, which are excluded from both duration columns.

Use duration in milliseconds for exact reconciliation. Decimal hours are displayed to nine decimal places. Amounts use the historical hourly rate, rounded half up to the nearest minor unit for the entire entry. Minor units are allocated to dates by largest remainder before period filtering, with ties going to the earlier date. Sum amounts separately in each currency. Non-billable and unrated work have blank rate and amount fields. An empty report exports the header row.

**Acceptance criteria:** Export totals match the report calculations, with documented rounding conventions and correct handling of time zones.

### FR-11 — Settings

**Priority: P0**

Settings include:

- Account information.
- Preferred currency.
- Time zone.
- Display preferences.
- Appearance: system, light, dark.
- Hourly rate defaults.
- Data export and account deletion.
- Authentication and session management.

Advanced settings are progressively disclosed.

## 7. AI functionality — post-MVP

### FR-12 — Timesheet review assistant

**Priority: P1**

Use OpenAI Agents SDK server-side to support optional intelligent workflows.

Initial use cases:

- Summarize weekly work.
- Identify possible gaps in entries.
- Suggest descriptions and classifications.
- Prepare proposed corrections.
- Generate plain-language reporting insights.

Agent output is treated as untrusted recommendations until validated.

Approval is required before proposed changes become official records.

The agent cannot silently modify finalized or invoiced entries.

### FR-13 — External agent access

**Priority: P2**

Provide an authenticated REST API and MCP interface for supported external agent clients.

Initial supported operations:

- Read active timer.
- Read clients and projects.
- Read time entries.
- Propose entries.
- Generate reporting summaries.
- Prepare CSV exports.

Actions must respect account ownership, authorization scopes, and rate limits.

### FR-14 — Agent Plugin

**Priority: P2**

Publish a portable Agent Plugin package containing:

- Plugin metadata.
- Agent Skills for supported workflows.
- MCP server configuration.
- Documentation and permissions.

Minuform will initially act as an external service accessible to agents, not as a general-purpose plugin execution host.

## 8. Information architecture

Primary navigation:

1. **Today** — Capture and review today's work.
2. **History** — Browse and edit recorded work.
3. **Reports** — Understand and export time.

Secondary functions:

- Clients and projects, accessible from selectors and contextual management.
- Settings and account management.
- Integrations, introduced when available.

The number of permanent navigation destinations should remain deliberately small.

## 9. Design and experience requirements

### Visual direction

**Quiet Editorial** · [Design system](design/DESIGN_SYSTEM.md) · [Screen specifications](design/SCREEN_SPECIFICATIONS.md)

Design characteristics:

- Warm ivory surfaces.
- Dark charcoal typography.
- A restrained coral accent for timer state and selected primary actions.
- Geometric accents.
- Large, readable numerical displays.
- Well-defined typographic hierarchy.
- Spacious layouts.
- Subtle native-feeling motion.
- Minimal visual noise.

### UX principles

- Important actions must be discoverable without documentation.
- A familiar project should be trackable in one primary action.
- Common operations must have keyboard shortcuts.
- Avoid modal dialogs for simple edits.
- Avoid unnecessary confirmation dialogs for reversible actions.
- Use explicit confirmations for destructive or financially sensitive changes.
- No permanent AI chat sidebar.
- No default onboarding tour.
- No complex project hierarchy.
- Consistent behavior across desktop and web.

### Accessibility

- Full keyboard navigation.
- Visible focus indicators.
- VoiceOver-friendly labels and announcements.
- Reduced-motion support.
- Accessible contrast ratios.
- Text scaling without losing core functionality.
- States must not rely on color alone.

## 10. Technical architecture

### Desktop

- Tauri 2.
- React + TypeScript.
- Vite.
- Rust for native integration.
- SQLite for durable local storage and offline operations.
- Native macOS menu bar support.
- Secure operating-system credential storage.

### Web

- Next.js App Router.
- React + TypeScript.
- Shared design system and domain validation.
- Responsive layouts.
- Authenticated API access.

### Backend

- TypeScript domain services.
- REST API with an OpenAPI contract.
- PostgreSQL as the authoritative database.
- Drizzle for data access and migrations.
- Standards-based authentication integration.
- Portable deployment architecture.

### Infrastructure

Vercel is the preferred initial web deployment platform, not a required platform dependency.

The application should be deployable to a compatible Node.js/container environment without rewriting business logic.

Database hosting must remain independent of the application hosting provider.

### AI

- OpenAI Agents SDK for optional intelligent operations.
- Server-side model access.
- Human approval for write operations.
- Configurable data minimization and tracing.
- Agent Plugins and MCP introduced after core functionality is stable.

## 11. Data and synchronization

Core domain entities:

- User.
- Identity.
- Workspace.
- Client.
- Project.
- Optional Task.
- Time Entry.
- Timer Session.
- Rate.
- Timesheet.
- Export.
- Audit Event.
- Agent Proposal (future).

Each record has a stable identifier and timestamps.

Time entries should be stored in a representation that preserves exact duration and timezone-independent instants.

A monotonic clock can support active local elapsed-time measurement, while persisted timestamps and recovery rules must also handle process restarts and system sleep.

Synchronization must handle offline creation, retries, duplicate requests, and concurrent edits. Conflicts affecting time or financial values must not be resolved silently.

Approved historical records must remain auditable.

## 12. Security and privacy

- Verify provider identity tokens server-side.
- Apply authorization on every API operation.
- Keep provider credentials and model API keys off the client.
- Store secrets in secure platform or server-side storage.
- Encrypt network connections.
- Restrict cross-account access at the data layer.
- Provide data export and deletion capabilities.
- Do not use client activity for advertising or employee surveillance.
- Never access calendars, repositories, or activity history without explicit authorization.
- Do not transmit detailed work descriptions to AI providers without clear user consent.

## 13. Non-functional requirements

### Performance

- Common local tracking interactions should feel immediate.
- The interface should remain responsive during synchronization.
- The desktop application should not require an active internet connection to track time.
- Reports should remain performant as historical records accumulate.

### Reliability

- Timer recovery after crashes or restarts.
- No duplicate entries from retries.
- Consistent reporting and export calculations.
- Clear synchronization and error states.
- Automated tests covering billing and timer edge cases.

### Quality

- Unit tests for financial calculations.
- Integration tests for authentication and data access.
- Cross-platform API contract tests.
- End-to-end tests for tracking and CSV export.
- Accessibility testing for critical user journeys.

## 14. Explicit non-goals

The MVP will not include:

- Team management or multi-user permissions.
- Payroll.
- Employee monitoring.
- Screenshots or activity surveillance.
- Automated invoicing.
- Payments.
- Expense management.
- Complex task or project planning.
- AI-powered automatic billing decisions.
- Plugin marketplace or executable third-party plugins.
- Windows, Linux, iOS, or Android native applications.
- Extensive external integrations.

## 15. Success metrics

### Product usability

- A new user can start the first timer in under one minute after sign-in.
- Starting work on an existing project requires one primary action.
- A common manual entry can be created in under 15 seconds.
- A monthly CSV export can be completed in a short, repeatable flow.

### Reliability

- No known data-loss defects in the release build.
- Correct billable totals in automated acceptance tests.
- Reliable recovery of interrupted timer sessions.
- Deterministic handling of duplicate synchronization requests.

### Early adoption

For an initial personal-use release, success means replacing the user's existing manual tracking process for an entire billing period and producing an accurate monthly timesheet.

Broader adoption and retention targets should be established only after user testing.

## 16. Delivery roadmap

### Milestone 1 — Core personal tracker

Google authentication, onboarding, projects, time entries, desktop timer, menu bar, local storage, cloud synchronization, web access, rates, Reports, and CSV export.

### Milestone 2 — Refinement

Enhanced History, keyboard workflows, accessibility improvements, polished reporting, and integration-quality improvements.

### Milestone 3 — Intelligent assistance

Optional OpenAI Agents SDK integration and the Timesheet Reviewer.

### Milestone 4 — Agent ecosystem

MCP server, API documentation, scoped agent permissions, and Agent Plugin distribution.

### Milestone 5 — Product expansion

Only after evidence of demand: collaborative workspaces, more platforms, advanced reporting, and additional integrations.

## 17. Open decisions

Before implementation, resolve:

1. Exact Google authentication/session library and native desktop sign-in integration.
2. PostgreSQL hosting provider.
3. Validate the proposed synchronization protocol and conflict handling in the architecture.
4. Validate the proposed CSV and billing conventions against a real billing period.
5. App Store distribution versus direct notarized macOS distribution.
6. Production typography, iconography and accessibility validation.
7. Trademark and domain clearance for Minuform.
8. Hosted service business model versus open-source licensing.

## 18. Release acceptance

The initial release is accepted when one individual can:

1. Sign in with Google on macOS and web.
2. Create a client and project with an hourly rate.
3. Record time through the macOS window and menu bar.
4. Continue recording without connectivity.
5. Recover work after a restart.
6. Synchronize records across applications without duplicates.
7. Review and correct historical entries.
8. Inspect billable hours and their monetary value.
9. Export an accurate monthly CSV.
10. Complete these workflows without using AI or configuring integrations.

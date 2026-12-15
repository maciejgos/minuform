# Issue #66 · Shared dropdown controls

[Issue](https://github.com/maciejgos/minuform/issues/66)

## Drawing Board

The user outcome is consistent, legible dropdowns across web and desktop. The
issue is a post-MVP usability correction and has no MF ID in PRODUCT_BACKLOG.md.
There are no blocking code dependencies. The entry points are the shared UI
selectors in Today, History, Reports, Projects, Settings, onboarding, the entry
editor (including ambiguous-time occurrences), and the catalog editor.

Acceptance preserves the existing option values, optional empty selections,
archive eligibility, billing/filter behavior, form submission and validation,
focus return, and Settings' device-time-zone action. Floating menus must work
inside the native HTML project dialog and within narrow viewports.

## Hot Seat · decisions resolved from repository evidence

Use React Aria Components as the composite-controls foundation. It supplies
selection, keyboard/typeahead, validation and focus behavior, with Quiet Editorial
styles in the shared UI package. Existing simple native inputs and buttons retain
their standard browser behavior. This issue migrates all existing single-selects;
additional composite controls can use the same library as they are introduced.
No data contracts, business rules or native storage boundaries change.

The approved History, Reports and Today mockups and production design system
supply the type, spacing, restrained color, border and corner treatment. Do not
introduce a competing themed component system.

## Workshop

`Select` is shared through `@minuform/ui/select`. Existing option declarations
serve as collection data; React Aria renders the controls. Both string and numeric
values normalize to the existing wire/form strings. Controlled selectors use
`value`/`onValueChange`; named defaulted selectors keep FormData and reset support.
Focus refs now point to the visible button. The device-zone action updates React
state rather than imperatively assigning a native select value.

## Proof Press

Resolved during iteration: placing the popup within a wrapping label could
reactivate the trigger after pointer selection. The popup now portals outside
labels, inside the closest native dialog or themed app shell (body otherwise).
The modal and Reports interaction regressions are covered by browser tests.

Final verification on Linux with Chromium, repeated after integrating main
through `1a6f922` (24-hour entry times and the updated navigation):

- `npm run typecheck` passed.
- `npm run build` passed for web and desktop frontend. Vite reports a 674 kB
  minified main chunk (206 kB gzip) and its advisory chunk-size warning.
- `npx tsc -p test/ui/tsconfig.json` passed.
- `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:ui`: 9 passed.
- Keyboard selection/typeahead, Escape, focus return, required selection, disabled
  fieldsets, optional empty selection, form submission/reset, modal client saving,
  Settings device-zone/default saving and appearance, and Today selection/cancel
  passed.
- History and Reports were exercised in light/dark at 390 and 1280 px, including
  populated results. Earlier empty-data captures were also inspected. The tests
  assert no horizontal document overflow and capture open and closed menus.
- `git diff --check` passed.

No remaining findings in the exercised flows. These are isolated fixtures using
production React components and in-memory transports, not authenticated deployed
or native macOS end-to-end sessions. Native macOS/Tauri, VoiceOver, touch hardware,
and platform-specific text scaling remain unverified in this Linux environment.
Rust was unchanged. Do not interpret frontend verification as native acceptance.

Representative actual captures:

![History dropdown, dark, 1280 px](issue-66/history-dark-wide.png)

![Reports dropdown, light, 390 px](issue-66/reports-light-narrow.png)

## Shipyard

Deliver through a feature PR linked with `Closes #66`; leave the issue open while
review is pending. GitHub Projects access is denied to the configured integration
(`Resource not accessible by integration (user.projectV2)`). Issue labels can be
updated, but project card synchronization must be completed by an authorized
maintainer. No new CLI scopes were requested.

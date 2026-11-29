---
name: minuform-proof-press
description: Review a Minuform diff or pull request for acceptance, correctness, accessibility, and fidelity to the Bauhaus-informed Quiet Editorial mockups.
---

# Minuform Proof Press

Identify the intended change from the live issue, PR description, or user request. Inspect the diff and call sites from the relevant base. Check that the affected path works as a user would reach it. Read the relevant sections of `ARCHITECTURE.md` and the PRD before evaluating contract or scope changes.

Choose the applicable failure scenarios. For time and sync, check concurrent commands, repeated delivery, restart, stale versions, workspace isolation, and preservation of pending work. For billing, check rate snapshots, local dates and DST, exact duration, currency grouping, and report/CSV reconciliation. Review the shared Rust and TypeScript fixture coverage when timer behavior changes.

For UI, compare rendered captures with the named PNGs in `design/mockups/`. Judge visible hierarchy, proportions, spacing, color, state clarity, and interaction fidelity against the mockup and production design system. Exercise relevant light/dark, narrow/wide, empty/error, keyboard, focus, text scaling, and VoiceOver behavior. Verify actual native behavior for menu-bar or window changes. Use the screen specs for views without dedicated images. Explicitly identify when only source-level review was possible.

Lead with actionable findings by severity. Include a file and line or specific screenshot/state, the failure a user encounters, and the expected behavior. Report verification gaps and say when there are no findings. A review request returns findings in chat. Edit or post them externally when requested.

## GitHub status

For review of a linked GitHub ticket, use `status: changes requested` for findings that block acceptance and `status: verified` when acceptance checks pass. Keep one status label and preserve unrelated labels. Verify the update. Close the issue when accepted work has landed and the user has authorized closure.

Apply each transition to the issue label and the Kanban card using the [Minuform GitHub workflow](../../../docs/GITHUB_WORKFLOW.md). For explicitly read-only requests, report status without editing it.

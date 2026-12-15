# Working on Minuform

Use the sections that apply to the request. A standalone change can go straight from scope to implementation and verification. For a tracked issue, use the live issue and board throughout delivery.

## Scope the work

- Use [GitHub Issues](https://github.com/maciejgos/minuform/issues) for ticket intake. Search by MF ID, issue number, or title. Read the issue and scope-changing comments, then inspect the affected code. When asked to pick the next ticket, use the [MVP board](https://github.com/users/maciejgos/projects/14/views/1) and choose the earliest unblocked P0 slice that advances the personal-use release. Check assignments, issue state, linked dependencies, merged work, and code when confirming readiness.
- Identify the user outcome, acceptance criteria, dependencies, affected entry points, and how to verify the result. Assign a ticket only when requested and the intended assignee is known.
- Resolve consequential questions from the repository first. If a decision still affects scope, interaction, or data integrity, ask one focused question with a recommendation and its concrete consequence. Test proposed contracts against the relevant [release acceptance scenarios](docs/Product%20Requirements%20Document.md#18-release-acceptance) before settling the design.

## Implement

- For linked issues, follow the [worktree conventions](docs/GITHUB_WORKFLOW.md#branch-and-delivery). Preserve unrelated edits and work through the feature's normal entry point.
- Follow the package boundaries and mutation guarantees in [AGENTS.md](AGENTS.md). Use shared Rust and TypeScript fixtures for timer transition changes.
- For UI work, open the relevant mockup PNGs before editing. Use the screen specifications for views without a dedicated mockup. Preserve the reference hierarchy, geometry, spacing, and restrained coral. Give the Today timer visual priority and use platform-appropriate framing.

## Verify and review

- Run `npm run typecheck` and `npm run build` for TypeScript changes. For native changes, build the desktop frontend and run `cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --features custom-protocol` on macOS.
- Exercise the affected user flows. For time and sync, check relevant restart, concurrency, retry, stale version, workspace isolation, and pending work scenarios. For billing, check rate snapshots, local dates and DST, exact duration, currency grouping, and report and CSV reconciliation.
- Compare rendered UI captures with the mockups. Exercise relevant themes, widths, populated and empty states, errors, keyboard navigation, focus, scaling, and VoiceOver. Verify menu-bar, window lifecycle, and shared timer changes in the native macOS app.
- Review the diff against the intended base and trace affected call sites. Lead a review with actionable findings by severity, with a file and line or a specific UI state. Record which acceptance criteria passed and any verification gaps, including when a check was limited to source inspection.

## Deliver tracked work

Follow the [GitHub workflow](docs/GITHUB_WORKFLOW.md) for status transitions. Use one status label and verify the corresponding board column. Intake can establish readiness or a concrete blocker. Implementation moves through in progress and in review. Review results determine changes requested or verified. Keep read-only requests read-only.

1. When asked to deliver, match acceptance criteria to evidence and check off satisfied items in the issue body. Preserve the rest of the issue and report outstanding criteria.
2. Stage the issue's changes explicitly. Commit with `Refs #N`, push, and open or update a draft PR against the default branch unless the user asks for a ready PR. Use the actual GitHub issue number in `Closes #N`, and include the summary, verification, and outstanding acceptance checks. Verify the remote branch and PR base.
3. When authorized to land, merge after required checks and reviews pass and acceptance gaps are resolved or waived. Verify the merge to the default branch, issue closure as completed, the verified label, and the Done column. Reuse existing delivery work when resuming.
4. After merge, check linked dependencies in GitHub and the full live list of open issues labeled `status: blocked`. Confirm each candidate's prerequisites against the default branch and its remaining blockers against the issue and comments. Move unstarted issues with all prerequisites satisfied to ready, verify both GitHub updates, and report the changed tickets and any remaining blockers.

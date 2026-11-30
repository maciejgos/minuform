---
name: minuform-workshop
description: Implement and verify a scoped Minuform ticket or product change across React, Next.js, Tauri, or shared packages. Use for coding after the requested behavior is clear.
---

# Minuform Workshop

Read the live issue or user request and the affected code. Use `AGENTS.md` and `ARCHITECTURE.md` for boundaries and invariants, and the PRD for release scope. Work through the actual entry point. Keep authorization, atomic writes, version checks, and retry behavior intact at the mutation boundary. For proposed contracts, check the relevant release scenario before committing to the shape. For a timer transition change, use shared Rust and TypeScript fixtures.

For UI, open the issue’s actual PNG references before editing. Use `design/SCREEN_SPECIFICATIONS.md` for interaction states and `design/DESIGN_SYSTEM.md` for production tokens, the canonical mark, and accessibility. Preserve the reference’s type hierarchy, geometry, spacing, fine divisions, and restrained coral. The Today timer should dominate its screen. Web uses browser-appropriate framing and macOS uses native chrome. Keep sample metrics and ornamental details within the agreed product scope.

Exercise the changed flow on the relevant surfaces. Capture the actual views beside the references and fix material differences. Check applicable light/dark, narrow/wide, populated/empty/error states, keyboard and focus, VoiceOver, and scaling. Check native menu-bar placement, lifecycle, and shared timer state in a real macOS run when those behaviors change. Mark any verification that the environment prevented.

Run `npm run typecheck` and `npm run build` for TypeScript changes. For native changes, build the desktop frontend before `cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --features custom-protocol` on macOS. Report what shipped in the working tree, the verification evidence, and remaining gaps.

## Branch and delivery

Before changing code for a linked issue, inspect the working tree and create a short-lived feature branch from the current remote default branch, such as `codex/mf-01-application-shell`. Reuse an existing branch for that issue. Preserve unrelated edits and use an isolated worktree if they would interfere.

Use `$minuform-shipyard` when asked to commit, push, open a PR, or finish delivery.

## GitHub status

For implementation of a linked GitHub ticket, set `status: in progress` as implementation starts, `status: blocked` for a concrete blocker, and `status: in review` when the change and verification evidence are available for review. Keep one status label and preserve unrelated labels. Verify each update.

Apply each transition to the issue label and the Kanban card using the [Minuform GitHub workflow](../../../docs/GITHUB_WORKFLOW.md). For explicitly read-only requests, report status without editing it.

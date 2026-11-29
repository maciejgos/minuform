---
name: minuform-drawing-board
description: Take or scope a Minuform GitHub issue, or choose the next ready ticket from the Minuform product backlog. Use before implementation or when explicitly asked to claim work.
---

# Minuform Drawing Board

Read `docs/PRODUCT_BACKLOG.md` and the live GitHub issue. Resolve an MF ID through the backlog and fetch the issue, including comments that change scope. For an unspecified ticket, compare live open issues and assignments, then choose the earliest unblocked P0 slice that advances the personal-use release. Consider closed issues, merged work, and current code when confirming dependencies. If a named ticket is blocked, identify the exact dependency and the smallest useful next step.

Produce a short handoff with the issue link, user outcome, acceptance boundaries, dependencies, likely package or platform entry points, and the evidence that will prove completion. For UI, open the named PNGs in `design/mockups/` and identify the composition and state transitions to preserve. Use `design/SCREEN_SPECIFICATIONS.md` for views without a dedicated image and `design/DESIGN_SYSTEM.md` for production behavior and tokens.

Claim a ticket in GitHub only when the user requests a claim or assignment and the intended assignee is known. Intake alone produces the handoff. Follow a combined request to take and build a ticket through implementation using `$minuform-workshop`. Route consequential unanswered product tradeoffs to `$minuform-hot-seat` when the user wants to work through them.

## GitHub status

For a linked GitHub ticket, use one `status: …` label at a time and preserve other labels. Use `status: ready` for unstarted work with satisfied dependencies, `status: blocked` for unmet dependencies or a concrete blocker, and `status: later` for deferred scope. When the user asks to take ownership and begin work, set `status: in progress` when work starts. Base status on live evidence and verify the label change.

Apply each transition to the issue label and the Kanban card using the [Minuform GitHub workflow](../../../docs/GITHUB_WORKFLOW.md). For explicitly read-only requests, report status without editing it.

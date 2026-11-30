---
name: minuform-shipyard
description: Deliver a reviewed Minuform GitHub issue by recording acceptance, committing and pushing its feature branch, opening a linked PR, and reconciling issue and board status after merge.
---

# Minuform Shipyard

Resolve the MF ID through [the product backlog](../../../docs/PRODUCT_BACKLOG.md). Read the live issue, review evidence, branch diff, and any existing PR. Use the [GitHub workflow](../../../docs/GITHUB_WORKFLOW.md) for label and board updates.

1. Match each acceptance criterion to review or verification evidence. Check off satisfied items in the issue body, preserving the rest of the body. Report any remaining criterion and its blocker. Use Workshop for implementation and Proof Press for review when further work is needed.
2. Stage the issue's changes explicitly. Preserve unrelated edits. Commit on the issue's feature branch and include the actual GitHub issue number as `Refs #N` in the commit message. Push the branch, then open or update its PR against the default branch. Include `Closes #N` in the PR description, plus a summary, verification results, and any outstanding acceptance checks. Verify the commit is on the remote branch and the PR targets the intended base.
3. Keep the issue and board in the applicable review state while the PR is open. When the user authorizes landing, merge through the PR once required checks and reviews pass and unresolved acceptance criteria are addressed or explicitly waived. If the PR has already merged, verify it targets the default branch. Confirm the linked issue closed as completed, close it if needed as part of authorized delivery, and verify the `status: verified` issue label and Done column. Reuse existing commits, PRs, and status updates when resuming.
4. Reconcile blockers before reporting merge closeout complete, including when resuming an already-merged PR. Use the backlog’s **Depends on** fields and the complete live list of open `status: blocked` issues to find dependents and catch stale labels from earlier merges. Resolve MF IDs to GitHub issue numbers and check each candidate’s issue body, comments, and dependency links for current blockers. Verify delivery prerequisites against work landed on the default branch. For unstarted work with all prerequisites satisfied and no remaining blocker, apply `status: ready`, remove `status: blocked` and any other stale status label, and set the board card to Ready. Re-read both the labels and the board column as described in the GitHub workflow. Report which tickets moved, each remaining blocker, and any checks or updates that could not be verified.

Report the commit, PR, issue, and any updated dependent issues with links. If a required review, check, or permission is pending, report the current state and the next condition for delivery.

---
name: minuform-shipyard
description: Deliver a reviewed Minuform GitHub issue by recording acceptance, committing and pushing its feature branch, opening a linked PR, and reconciling issue and board status after merge.
---

# Minuform Shipyard

Resolve the MF ID through [the product backlog](../../../docs/PRODUCT_BACKLOG.md). Read the live issue, review evidence, branch diff, and any existing PR. Use the [GitHub workflow](../../../docs/GITHUB_WORKFLOW.md) for label and board updates.

1. Match each acceptance criterion to review or verification evidence. Check off satisfied items in the issue body, preserving the rest of the body. Report any remaining criterion and its blocker. Use Workshop for implementation and Proof Press for review when further work is needed.
2. Stage the issue's changes explicitly. Preserve unrelated edits. Commit on the issue's feature branch and include the actual GitHub issue number as `Refs #N` in the commit message. Push the branch, then open or update its PR against the default branch. Include `Closes #N` in the PR description, plus a summary, verification results, and any outstanding acceptance checks. Verify the commit is on the remote branch and the PR targets the intended base.
3. Keep the issue and board in the applicable review state while the PR is open. When the user authorizes landing, merge through the PR once required checks and reviews pass and unresolved acceptance criteria are addressed or explicitly waived. If the PR has already merged, verify it targets the default branch. Confirm the linked issue closed as completed, close it if needed as part of authorized delivery, and verify the `status: verified` issue label and Done column. Reuse existing commits, PRs, and status updates when resuming.
4. For each open issue that depends on the completed ticket, resolve its MF IDs through the backlog and check live issue comments and dependency links, and verify all prerequisites against landed work. Move a blocked ticket to Ready only when every prerequisite is satisfied and no other blocker remains. Verify the label and board column. Report newly ready tickets and the remaining prerequisites for still-blocked tickets.

Report the commit, PR, issue, and any updated dependent issues with links. If a required review, check, or permission is pending, report the current state and the next condition for delivery.

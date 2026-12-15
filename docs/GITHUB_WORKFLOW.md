# Minuform GitHub workflow

The [Minuform - MVP board](https://github.com/users/maciejgos/projects/14/views/1) tracks issues from `maciejgos/minuform`. When you change a ticket’s workflow status, apply the matching issue label and board column.

| Issue label | Project Status |
| --- | --- |
| `status: ready` | Ready |
| `status: blocked` | Backlog |
| `status: later` | Backlog |
| `status: in progress` | In progress |
| `status: changes requested` | In progress |
| `status: in review` | In review |
| `status: verified` | In review until accepted work lands, then Done |

Use the live issue and delivery evidence to choose the transition. Review approval alone leaves the card in In review. If an issue has no card, add it to the board before setting its Status. Preserve unrelated issue labels and project fields. For explicitly read-only requests, report the status without editing it.

## Branch and delivery

Implement in a dedicated issue worktree. Reuse the issue's worktree for follow-up changes. Start a new worktree at the current remote default branch with a detached HEAD, or at the existing issue branch if it contains prior work. For delivery, create or reuse the short-lived `codex/mf-NN-short-title` branch in the issue worktree. Include the actual GitHub issue number in commits and link the PR with `Closes #N`. Use the PR to land the work on the default branch. After merge, remove the issue worktree and delete the feature branch when they are no longer needed.

When asked to deliver, check off acceptance criteria supported by evidence and include verification results and any gaps in the draft PR. Merge when authorized and required checks and reviews pass.

After merge, verify the issue closed as completed with the verified label and the card moved to Done. Check linked dependencies and open blocked issues. Move unstarted issues to Ready once their prerequisites have landed and their remaining blockers are resolved. Verify both issue and board updates.

## Update and verify

1. Resolve the issue by actual GitHub issue number and confirm its repository. Use `gh project view 14 --owner maciejgos --format json` for the project ID, `gh project field-list 14 --owner maciejgos --format json` for the Status field and option IDs, and `gh project item-list 14 --owner maciejgos --limit 100 --format json` for the card ID. If an issue is absent, confirm membership with a complete listing before using `gh project item-add 14 --owner maciejgos --url ISSUE_URL --format json`.
2. Set the card column with `gh project item-edit --project-id PROJECT_ID --id ITEM_ID --field-id STATUS_FIELD_ID --single-select-option-id OPTION_ID` if it differs. Apply the desired issue status label, then remove any other `status: ` labels. Skip changes where the live value already matches.
3. Re-read the issue labels and card Status to confirm both. If one write fails, re-read both and retry only the missing change when the cause is recoverable. Report any remaining mismatch. If GitHub denies Projects access, keep the issue workflow current where possible and say the board update is pending. Expanding CLI permissions requires the user’s approval.

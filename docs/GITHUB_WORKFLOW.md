# Minuform GitHub workflow

Keep one status label per issue and match it to the [MVP board](https://github.com/users/maciejgos/projects/14/views/1).

| Issue label | Project Status |
| --- | --- |
| `status: ready` | Ready |
| `status: blocked` | Backlog |
| `status: later` | Backlog |
| `status: in progress` | In progress |
| `status: changes requested` | In progress |
| `status: in review` | In review |
| `status: verified` | In review until accepted work lands, then Done |

Add missing cards before setting Status. Preserve unrelated labels and project fields. Verify both updates.

## Branch and delivery

Reuse the issue worktree or start one from the existing issue branch or current remote default branch. For delivery, use `codex/mf-NN-short-title`, `Refs #N` in commits, and `Closes #N` in the PR. Use the actual GitHub issue number for both references.

Check off acceptance criteria supported by evidence. Merge when authorized and required checks and reviews pass. Verify the issue closed as completed, has the verified label, and is in Done. Check linked dependencies and open blocked issues. Move unstarted issues to Ready once all blockers are resolved.

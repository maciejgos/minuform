# Minuform workflow

1. **Scope.** Read the [GitHub issue](https://github.com/maciejgos/minuform/issues), comments, and dependencies. For tracked changes, use the [issue worktree](docs/GITHUB_WORKFLOW.md#branch-and-delivery).
2. **Implement.** Use the [PRD release scenarios](docs/Product%20Requirements%20Document.md#18-release-acceptance) for contract changes and the [mockups](design/mockups/), [screen specs](design/SCREEN_SPECIFICATIONS.md), and [design system](design/DESIGN_SYSTEM.md) for UI changes.
3. **Verify.** Run the applicable [gate](README.md#verification) and report results and gaps. For substantive code changes, have read-only subagents review boundary inputs, security, backward compatibility, test validity, and concurrency.
4. **Deliver.** When asked, open a draft PR using the [template](.github/pull_request_template.md). Follow the [GitHub workflow](docs/GITHUB_WORKFLOW.md) for status updates and merge closeout.

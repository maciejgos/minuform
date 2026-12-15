# Minuform workflow

1. **Scope.** For tracked work, read the [GitHub issue](https://github.com/maciejgos/minuform/issues), comments, and dependencies. Confirm the outcome and acceptance criteria before changing code.
2. **Set up.** Use the [local setup](README.md#local-development) and follow the [worktree conventions](docs/GITHUB_WORKFLOW.md#branch-and-delivery) for linked issues.
3. **Implement.** Follow [AGENTS.md](AGENTS.md) and work through the feature’s normal entry point. Use the [PRD release scenarios](docs/Product%20Requirements%20Document.md#18-release-acceptance) for contract changes and the [mockups](design/mockups/) for UI changes.
4. **Verify.** Run [`npm run check`](README.md#verification) and exercise the affected flows. For substantive code changes, ask read-only subagents to review the diff for boundary inputs, security, backward compatibility, test validity, and concurrency. Record results and any gaps.
5. **Deliver.** When asked, open a draft PR using the [PR template](.github/pull_request_template.md). Follow the [GitHub workflow](docs/GITHUB_WORKFLOW.md#branch-and-delivery) for issue and board updates, merge, and closeout.

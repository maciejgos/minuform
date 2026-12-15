# Minuform

## Start here

| Source | Use it for |
| --- | --- |
| [README](README.md#local-development) | Local setup and commands for web and macOS |
| [Architecture](ARCHITECTURE.md) | Package ownership, contracts, and invariants |
| [Product requirements](docs/Product%20Requirements%20Document.md) | MVP scope and release scenarios |
| [Screen specifications](design/SCREEN_SPECIFICATIONS.md) and [design system](design/DESIGN_SYSTEM.md) | UI composition, interaction states, tokens, and accessibility |
| [GitHub workflow](docs/GITHUB_WORKFLOW.md) | Issue worktrees, branch naming, and issue and board updates |

Use [WORKFLOW.md](WORKFLOW.md) as the project guide for taking a task from scope through verification and delivery.

## Rules

- Keep business rules pure in `packages/domain`, versioned wire contracts in `packages/contracts`, shared React code in `packages/ui`, and application services, authorization, and PostgreSQL in `packages/server`.
- Keep Next.js handlers and Tauri commands thin. Rust owns the desktop SQLite journal, outbox, Keychain, and native lifecycle. Both desktop surfaces use the same persisted timer state.
- Apply SOLID at real boundaries. Give modules one responsibility, inject I/O through narrow ports where substitution matters, and compose concrete adapters at the app boundary. Use GoF patterns such as Adapter for platform integration and Strategy for genuinely interchangeable policies.
- Preserve workspace authorization, atomic writes, idempotency, and version checks at mutation boundaries. Use shared Rust and TypeScript fixtures for timer transitions. Keep time and money arithmetic aligned with the architecture.
- Run `npm run typecheck` and `npm run build` for TypeScript changes. Check native changes with `cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --features custom-protocol` on macOS after building the desktop frontend.

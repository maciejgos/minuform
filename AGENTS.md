# Minuform

Read [ARCHITECTURE.md](ARCHITECTURE.md) before changing boundaries or invariants. Use the [PRD](docs/Product%20Requirements%20Document.md) for MVP scope and the [design system](design/DESIGN_SYSTEM.md) for UI work. Validate proposed contracts against release scenarios before freezing them.

- Keep business rules pure in `packages/domain`, versioned wire contracts in `packages/contracts`, shared React code in `packages/ui`, and application services, authorization, and PostgreSQL in `packages/server`.
- Keep Next.js handlers and Tauri commands thin. Rust owns the desktop SQLite journal, outbox, Keychain, and native lifecycle. Both desktop surfaces use the same persisted timer state.
- Apply SOLID at real boundaries. Give modules one responsibility, inject I/O through narrow ports where substitution matters, and compose concrete adapters at the app boundary. Use GoF patterns such as Adapter for platform integration and Strategy for genuinely interchangeable policies.
- Preserve workspace authorization, atomic writes, idempotency, and version checks at mutation boundaries. Use shared Rust and TypeScript fixtures for timer transitions. Keep time and money arithmetic aligned with the architecture.
- Run `npm run typecheck` and `npm run build` for TypeScript changes. Check native changes with `cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --features custom-protocol` on macOS after building the desktop frontend.

## Releases and milestones

- Give every GitHub issue one planned release milestone, including follow-up bugs and discovery. Use the exact SemVer number as the milestone title (for example, `0.1.0`); put the release scope in its description. Keep roadmap versions tentative until their scope is agreed.
- Treat the milestone as a plan, not the version running in the app. Follow [the release runbook](docs/MF-18.md) to set the root `package.json` and lockfile to the milestone version before building the release. Web and macOS Settings and the macOS bundle already read that source at build time. Confirm the displayed version on both candidates and match it to the release tag (`v<version>`) and candidate commit before closing the milestone.

# Minuform

Follow [WORKFLOW.md](WORKFLOW.md). Read [ARCHITECTURE.md](ARCHITECTURE.md) before changing boundaries or invariants.

- Keep business rules in `packages/domain`, versioned wire contracts in `packages/contracts`, shared React code in `packages/ui`, and application services, authorization, and PostgreSQL in `packages/server`.
- Keep Next.js handlers and Tauri commands thin. Rust owns SQLite, the outbox, Keychain, and native lifecycle. Both desktop surfaces share one persisted timer state.
- Preserve workspace authorization, atomicity, idempotency, and version checks at mutation boundaries. Use shared Rust and TypeScript timer fixtures and follow the architecture’s time and money rules.

## Releases and milestones

- Give every GitHub issue one planned release milestone, including follow-up bugs and discovery. Use the exact SemVer number as the milestone title (for example, `0.1.0`); put the release scope in its description. Keep roadmap versions tentative until their scope is agreed.
- Treat the milestone as a plan, not the version running in the app. Follow [the release runbook](docs/MF-18.md) to set the root `package.json` and lockfile to the milestone version before building the release. Web and macOS Settings and the macOS bundle already read that source at build time. Confirm the displayed version on both candidates and match it to the release tag (`v<version>`) and candidate commit before closing the milestone.

# Minuform

Follow [WORKFLOW.md](WORKFLOW.md). Read [ARCHITECTURE.md](ARCHITECTURE.md) before changing boundaries or invariants.

- Keep business rules in `packages/domain`, versioned wire contracts in `packages/contracts`, shared React code in `packages/ui`, and application services, authorization, and PostgreSQL in `packages/server`.
- Keep Next.js handlers and Tauri commands thin. Rust owns SQLite, the outbox, Keychain, and native lifecycle. Both desktop surfaces share one persisted timer state.
- Preserve workspace authorization, atomicity, idempotency, and version checks at mutation boundaries. Use shared Rust and TypeScript timer fixtures and follow the architecture’s time and money rules.

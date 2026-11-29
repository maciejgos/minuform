# Minuform

Read [ARCHITECTURE.md](ARCHITECTURE.md) before changing boundaries or invariants. Use the [PRD](docs/Product%20Requirements%20Document.md) for MVP scope and the [design system](design/DESIGN_SYSTEM.md) for UI work. Validate proposed contracts against release scenarios before freezing them.

- Keep business rules pure in `packages/domain`, versioned wire contracts in `packages/contracts`, shared React code in `packages/ui`, and application services, authorization, and PostgreSQL in `packages/server`.
- Keep Next.js handlers and Tauri commands thin. Rust owns the desktop SQLite journal, outbox, Keychain, and native lifecycle. Both desktop surfaces use the same persisted timer state.
- Apply SOLID at real boundaries. Give modules one responsibility, inject I/O through narrow ports where substitution matters, and compose concrete adapters at the app boundary. Use GoF patterns such as Adapter for platform integration and Strategy for genuinely interchangeable policies.
- Preserve workspace authorization, atomic writes, idempotency, and version checks at mutation boundaries. Use shared Rust and TypeScript fixtures for timer transitions. Keep time and money arithmetic aligned with the architecture.
- Run `npm run typecheck` and `npm run build` for TypeScript changes. Check native changes with `cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --features custom-protocol` on macOS after building the desktop frontend.

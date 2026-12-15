<p align="center">
  <img src="assets/minuform-banner.png" alt="Minuform · Time, beautifully accounted for." width="100%" />
</p>

<p align="center">
  <strong>Time, beautifully accounted for.</strong><br />
  A calm, beautifully crafted workspace for tracking time and understanding your work.
</p>

<p align="center">
  <a href="#the-idea">The idea</a> ·
  <a href="#the-experience">Experience</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#roadmap">Roadmap</a> ·
  <a href="#license">License</a>
</p>

---

## The idea

**Minuform** is an open-source, design-first time tracker for independent professionals, consultants, engineers, and creators.

Time tracking should be almost invisible. Start working. Track your time. Understand where it goes. Get back to what matters.

Minuform brings together a frictionless timer, thoughtfully organized work, focused analytics, and — in time — an optional intelligent assistant. No bloated project-management suite. No productivity theater.

**Less administration. More meaningful work.**

> **Status:** Early development. This README describes the product direction and planned capabilities, not a fully shipped application.

## The experience

| **01 / Track** | **02 / Organize** | **03 / Understand** |
| :--- | :--- | :--- |
| Start, pause, and resume a timer. Add or edit entries manually. | Associate work with clients, projects, and tasks. | See daily, weekly, and monthly activity, billable time, and project breakdowns. |

| **04 / Export** | **05 / Ask** | **06 / Anywhere** |
| :--- | :--- | :--- |
| Prepare CSV timesheets for invoicing or reporting. | Eventually query your work in natural language using an optional AI assistant. | A focused macOS app and companion web experience. |

### Designed to disappear

- **Form follows function.** Modernist geometry, confident typography, purposeful color, generous space.
- **The timer comes first.** Your current activity is always clear and accessible.
- **Intelligence without friction.** AI should simplify existing tasks, never become a prerequisite.
- **Calm by default.** No unnecessary dashboards, interruptions, or configuration.
- **Your data stays useful.** Time records must remain understandable and exportable.

## One product, two interfaces

**Minuform for macOS** — a lightweight desktop workspace built with **Tauri 2 + React**, with keyboard-friendly interactions and a timer close at hand.

**Minuform for Web** — a responsive **Next.js** application for reviewing entries, managing projects, exploring insights, and exporting reports.

Both experiences share the coral Minuform mark and the [Quiet Editorial design system](design/DESIGN_SYSTEM.md).

## What about AI?

The planned **Minuform Assistant** uses the **OpenAI Agents SDK** to help with tasks such as:

> “How many billable hours did I record this week?”
>
> “Show me the time I spent on Project Atlas.”
>
> “Prepare my November timesheet.”

AI is **optional**. Minuform must be excellent at tracking time with no AI enabled. Support for **Agent Plugins** is an exploration for a later phase.

## Beyond the screen

**Minuform Companion** is an exploratory concept for a compact, voice-first desktop device. Imagine starting a timer or asking for a timesheet simply by speaking to it. Hardware and voice workflows are **not part of the initial release**.

## Architecture

| Area | Planned technology |
| :--- | :--- |
| macOS | Tauri 2, React, TypeScript |
| Web | Next.js, React, TypeScript |
| Design | Shared design tokens and components |
| Authentication | Sign in with Google first |
| AI assistant | OpenAI Agents SDK |
| Agent extensibility | Agent Plugins — later exploration |
| Infrastructure | Cloud-agnostic by design |

Backend, persistence, synchronization, deployment, and other implementation details will be documented as decisions are made in `ARCHITECTURE.md`.

## Roadmap

### 01 — Foundation
- [ ] Shared design system and application foundations
- [ ] Sign in with Google
- [ ] Clients, projects, and tasks
- [ ] Core timer and manual time entries

### 02 — Clarity
- [ ] Daily, weekly, and monthly views
- [ ] Analytics and billable-time reporting
- [ ] CSV timesheet export
- [ ] Cross-device synchronization

### 03 — Intelligence
- [ ] Optional assistant built with OpenAI Agents SDK
- [ ] Natural-language queries and timesheet preparation
- [ ] Explore plugin-based workflows

### 04 — Beyond the screen
- [ ] Explore a voice-first experience
- [ ] Prototype the Minuform Companion concept

This roadmap expresses intent rather than release commitments.

Use [GitHub Issues](https://github.com/maciejgos/minuform/issues) to find tickets, dependencies, and acceptance criteria. The [MVP board](https://github.com/users/maciejgos/projects/14/views/1) tracks ticket status.

## Design philosophy

Minuform draws on Bauhaus and modernist principles without becoming a decorative theme: bold hierarchy, disciplined geometry, purposeful color, and interactions that feel effortless. The goal is to create a time tracker you genuinely enjoy using.

## Development and contributions

Minuform is at an early stage. Setup instructions, repository conventions, and contribution guidelines will follow once the initial application structure is established. Thoughtful feedback and design discussions are welcome.

## License

Minuform is released under the **MIT License**. See [LICENSE](LICENSE) for the full text.

---

<p align="center">
  <strong>minuform</strong><br />
  <sub>Make time for what matters.</sub>
</p>

## Local development

Use Node.js 24 and npm. Install workspace dependencies with `npm ci`.

For Google sign-in with Docker Compose, set `GOOGLE_CLIENT_ID` and
`GOOGLE_CLIENT_SECRET` in the shell or the ignored root `.env` file before
running `docker compose up`. Register
`http://localhost:3000/api/v1/auth/google/callback` on the Google OAuth client.

| Command | Purpose |
| --- | --- |
| `npm run dev:web` | Start Next.js at http://localhost:3000. |
| `npm run dev -w @minuform/desktop` | Preview the desktop frontend at http://127.0.0.1:5173. |
| `npm run dev:desktop` | Launch the Tauri app on macOS with Rust and Xcode Command Line Tools installed. |
| `npm run typecheck` | Check both TypeScript apps. |
| `npm run build` | Build the Next.js app and Vite frontend. |

For web deployment, macOS packaging, and release verification, see the [release candidate guide](docs/MF-18.md).

### Verification

Run `npm ci` and `npx playwright install chromium` first. Use a disposable PostgreSQL database and set both `DATABASE_URL` and `DATABASE_URL_UNPOOLED` for it. Keep local port 3000 free for the UI and HTTP integration tests.

- `npm run check` runs the full gate on macOS, including Rust with embedded desktop assets.
- `npm run check -- javascript` runs type checks, builds, domain tests, Playwright, and PostgreSQL and HTTP integration tests.
- `npm run check -- native` builds the desktop frontend and runs the Rust check and tests on macOS.

[CI](.github/workflows/ci.yml) runs the JavaScript and native gates in separate jobs.

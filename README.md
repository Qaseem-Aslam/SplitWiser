# SplitWiser

**SplitWiser** is a 100% free, unlimited, mobile-first **multi-currency group expense and debt-simplification calculator** built for friend trips, group dinners, and shared households.

## What It Is, Who It Is For & Why This Calculator Was Chosen

Friends splitting shared costs across cash and disparate banking apps often fall back on Splitwise, whose free tier now imposes strict daily expense limits, ad countdowns, and cluttered multi-field forms—while bank-native splitters lock everyone into a single bank or country.

SplitWiser focuses on what persistent friend groups actually need:
- **Exact Integer Accounting:** Zero floating-point currency math—every expense, split, balance, and settlement is calculated and stored in exact integer minor units across 28 curated ISO 4217 currencies (0, 2, and 3 decimal places) with deterministic Largest Remainder penny distribution.
- **All 4 Split Modes + Multi-Payer:** Equal, Exact Amounts, Percentages, and Shares/Weights with single or multiple payers.
- **Isolated Multi-Currency Debt Simplification:** Per-currency balances stay strictly isolated (no arbitrary currency conversion), with toggleable **Simplify Debts** vs. **direct person-to-person balances** and an expandable *"How is this calculated?"* breakdown.
- **Radical Trust & Payment Coordination:** Permanent field-level **Edit History** directly on every expense, **Consent-Based Group Invitations** protecting friends' receive-only **Payment Details**, and **Two-Sided Settlement Confirmation** so nobody can unilaterally wipe a debt.
- **Email + Password with Mandatory Email Verification:** Bcrypt-hashed passwords with email verification, forgot/reset password, and email-bound `INVITED → ACTIVE` auto-inheritance for unregistered friends.

---

## Time & Scope Note

The assignment suggested spending **2 to 4 hours**. In full transparency, I got carried away and spent **about 8–10 hours of hands-on work in total**—including roughly **2 hours in manual browser testing and code review alone**, on top of AI-directed product discovery, Signal Rail UI design, full-stack NestJS/React/SQLite implementation, mutation testing, and security hardening—so that the app feels genuinely usable end-to-end rather than a thin prototype.

---

## Live Public Demo (Addition to Local Setup)

A hosted preview is available at:

**https://splitwiser-sand.vercel.app**

> **Note:** This public URL is provided **in addition to** the local setup below, not as a replacement. On Vercel, authenticated sessions remain continuous across serverless cold starts and multi-container scaling via HMAC-SHA256 signed `HttpOnly` cookies (`SESSION_SECRET`, `Cache-Control: no-store`), while the API's ephemeral `/tmp/splitwiser.db` (`SEED_DEMO=true`) resets expense and settlement changes to the seeded demo data on cold start and disables `/api/dev/*` in production. To explore immediately on the live URL without needing email delivery, sign in with any seeded demo account:
>
> | Email | Password | Seeded Role & Groups |
> | :--- | :--- | :--- |
> | `maya@splitwiser.app` | `demo1234` | Group Organizer (`Lisbon Trip`, `Flat 4B Utilities`) |
> | `bilal@splitwiser.app` | `demo1234` | Group Member (`Lisbon Trip`, `Flat 4B Utilities`, `Friday Dinner Club`) |
> | `sara@splitwiser.app` | `demo1234` | Group Member (`Lisbon Trip`, `Friday Dinner Club`) |

---

## Local Setup (Clean Computer)

### Prerequisites
- **Node.js >=22.13.0** (required for unflagged built-in `node:sqlite` `DatabaseSync` support). Root `package.json` keeps `"engines": { "node": "22.x" }` for Vercel's major-version-only engine policy, while `apps/api/package.json` and the startup check enforce `>=22.13.0`.
- **Zero native compilers**, **zero paid accounts**, **zero API keys**, and **zero cloud services** are required locally.

### Install & Run in 2 Commands

```bash
npm install
npm run dev
```

`npm run dev` runs a single cross-platform launcher ([`scripts/dev.mjs`](./scripts/dev.mjs)) that:
1. Builds the shared accounting & validation package (`@splitwiser/shared`).
2. Starts the **NestJS API** on `http://localhost:3001/api` (automatically applying SQLite migrations and seeding demo data on first boot).
3. Starts the **React + Vite web app** on `http://localhost:5173`.
4. Enables the built-in **Demo Inbox** locally so you can test new user registration, 24-hour email verification, 7-day friend invite links, and 15-minute password resets right in the browser with no SMTP configuration.

You can also run either service individually if needed:
- `npm run dev:api` — NestJS API only (`http://localhost:3001/api`)
- `npm run dev:web` — Vite frontend only (`http://localhost:5173`)

---

## Running Tests & Verification

```bash
# Type-check all workspaces (@splitwiser/shared, @splitwiser/api, @splitwiser/web)
npm run typecheck

# Production build of all 3 workspaces
npm run build

# Automated test suite (39 tests total):
#   - 11 shared accounting math, rounding, debt-simplification & validation tests
#   - 14 SQLite persistence & repository contract tests
#   - 14 NestJS HTTP end-to-end integration tests
npm run test

# Targeted mutation testing suite (31 mutants M01-M31 across shared math, DB & API — 100% kill rate)
npm run test:mutate
```

---

## AI Tooling, Model & Authorship

- **AI Tool & Model Used:** **Google Antigravity** with **Gemini** (Gemini 4 Neon High; no other AI tool or model was used).
- **Manual Code Changes:** **None.** 100% of the source code was generated by the AI under Qaseem Aslam's product direction, architectural constraints, code review, and hands-on browser testing.
- **Review-Driven Fixes Directed to the AI:** During manual testing and code review, several concrete bugs and edge cases were caught and directed back to the AI to fix and lock down with automated + mutation tests, including:
  - Live preview vs. server save penny parity on Largest Remainder splits (unified client-generated canonical `draftExpenseId`).
  - Strict rejection of comma decimals (`"4,05"`) instead of silently stripping commas into `$405.00`.
  - 64-bit `BigInt64Array` subset sums to prevent 32-bit overflow on high-denomination currencies (`PKR`, `IDR`, `VND`).
  - Per-currency balance fault isolation so a corrupted currency never breaks healthy currencies in the same group.
  - Settlement `idempotencyKey` payload verification (`409 IDEMPOTENCY_KEY_MISMATCH`) with automatic client refresh and key rotation.
  - Semantic balance color alignment (green = owed to you, coral/red = you owe) and `ErrorBoundary` route/profile/user reset via `resetKey`.
  - Multi-dimensional login rate limiting across email, device, and IP (`(email, ip, device)`, `(email, ip)`, `(email, device)`, per-device, per-IP, and a higher global per-email ceiling) plus zero-enumeration Forgot Password.
  - Consent-based group invitations (`invite_status = PENDING`) so adding an existing user never exposes their payment details or traps them in unsolicited expenses before they accept.
  - Stateless HMAC-SHA256 signed session continuity (`sws1.` tokens bound to password-hash version + logout revocation) with `Cache-Control: no-store` and atomic post-login group loading so serverless cold starts and concurrent requests never log users out or bounce back to login.
  - Explicit mobile CSS Grid row placement (`grid-row: 1 / 2 / 3`) and safe-area sizing so the mobile bottom navigation bar stays pinned below the workspace.
  - Single-entry `MAX_AMOUNT_MINOR` (`$10,000,000,000.00` / `10^12` minor units) cap with readable `400 AMOUNT_TOO_LARGE` errors enforced across shared currency parsing, expenses (create & edit), settlements, and live frontend amount validation.
  - Plain-language UX copy audit replacing developer jargon (`ledger`, `soft-deleted`, `pairwise`, `payout`, `Dev Mail Inbox`) across the web app, shared package, and API messages, alongside a concise, non-technical rewrite of [`docs/app-roles.md`](./docs/app-roles.md).
  - Removed silent `onKeyDown` comma suppression across all 6 numeric inputs (`ExpenseModal` and `SettleUpModal`) so typing `"4,05"` stays visible and immediately triggers inline comma validation instead of silently saving `$405.00`.
  - Wrapped custom styles in [`apps/web/src/index.css`](./apps/web/src/index.css) inside Tailwind CSS v4 `@layer base` / `@layer components` to fix checkbox/input overlaps while editing expenses and password eye-toggle overlaps, plus comprehensive small-screen QA fixes (4-column non-overflowing mobile tabs, iOS safe-area insets, 44px mobile touch targets, and non-clipping cards/modals down to 320px).
  - Enforced `Node.js >=22.13.0` for unflagged built-in `node:sqlite` via `apps/api/package.json` and runtime startup guards while keeping `"22.x"` in root `package.json` for Vercel compatibility.
  - Final pre-submission audit polish: added honest hosted-preview email notices and a quick demo-account jump on Sign In, upgraded *"How is this calculated?"* with a per-person `Paid − Share ± Confirmed Repayments = Net` table, removed the duplicate Simplify Debts toggle, enabled Bank Transfer auto-selection when clicking a payment card, and aligned rubric phrasing and UI labels across [`docs/app-roles.md`](./docs/app-roles.md) and [`docs/user-stories.md`](./docs/user-stories.md).

---

## Browser Testing, Assumptions & Known Limitations

- **Browsers Tested:** Manually tested in **Google Chrome** and **Mozilla Firefox** on **Windows**. **Safari was not tested** (Windows development environment).
- **No FX Conversion:** Multi-currency expenses stay strictly isolated per currency; automatic currency conversion and cross-currency netting are intentionally out of scope for MVP.
- **Manual Settlements Only:** SplitWiser records and mutually confirms manual Cash / Bank Transfer settlements and shares receive-only payment details; it does not process payments or connect to bank feeds.
- **Large-Group Debt Simplification (`> 12` Non-Zero Members):** Simplified Debts runs exact subset-partition dynamic programming for groups with `<= 12` non-zero members per currency (finding the global minimum transfer count). Because global min-cash-flow partitioning is NP-hard, larger groups (`> 12` non-zero members in a currency) fall back to a deterministic greedy matcher (`<= M - 1` transfers, zero cycles, 100% exact net balances), which may occasionally produce a few extra transfers compared to the theoretical global minimum.
- **Persistence Layer:** The NestJS API uses a hexagonal `IDatabaseProvider` + 9-repository interface design ready for PostgreSQL, with the SQLite adapter (`node:sqlite`) implemented for zero-setup local MVP execution and ephemeral `/tmp/splitwiser.db` used on the Vercel preview.
- **No Real-Time WebSocket Sync:** Sync uses explicit Refresh, tab-focus refresh (`visibilitychange`), mandatory pre-settle balance refresh, and `409 Conflict` optimistic concurrency checks on expense edits.
- **Local Email Capture:** Production SMTP delivery is not wired in MVP; local runs provide the in-app **Demo Inbox**, while the Vercel demo provides seeded demo accounts.

---

## Documentation & Repository Layout

### Assignment Deliverables
- [`docs/app-roles.md`](./docs/app-roles.md) — Who uses the app (3 roles with distinct needs, equal member permissions, and strict boundaries)
- [`docs/jobs-to-be-done.md`](./docs/jobs-to-be-done.md) — Solution-free Jobs to Be Done (`J-1`–`J-12`)
- [`docs/user-stories.md`](./docs/user-stories.md) — Traceable User Stories (`S-1`–`S-14`) with `Given / When / Then` acceptance criteria and honest `Implemented` / `Not implemented` status
- [`transcripts/`](./transcripts/README.md) — Exported AI session transcript directory ([`transcripts/session-01.jsonl`](./transcripts/session-01.jsonl))

### Supporting Product, Design & Engineering Docs
- [`docs/PRD.md`](./docs/PRD.md) — Complete Product Requirements Document
- [`docs/DATABASE_ARCHITECTURE.md`](./docs/DATABASE_ARCHITECTURE.md) — Hexagonal database ports/adapters, ER diagram & PostgreSQL migration guide
- [`docs/PM_VERIFICATION_REPORT.md`](./docs/PM_VERIFICATION_REPORT.md) — End-to-end verification & audit report
- [`docs/mockups/`](./docs/mockups/) — Signal Rail mobile & desktop UI design mockups

### Codebase Structure
- `packages/shared/` — Pure TypeScript minor-unit currency parser/formatter, split math, Largest Remainder rounding, balance & debt simplification engine, and validation helpers
- `apps/api/` — NestJS 11 REST API, authentication/rate limiting, domain services, and SQLite hexagonal repository adapter
- `apps/web/` — React 19 + Vite + Tailwind CSS v4 mobile-first PWA frontend
- `api/` — Vercel serverless entrypoint forwarding `/api/*` to the NestJS Express app
- `scripts/` — Cross-platform dev launcher (`dev.mjs`) and 31-mutant mutation test runner (`mutation-test.mjs`)

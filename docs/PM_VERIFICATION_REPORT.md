# SplitWiser MVP — Staff PM Empirical Verification Report

| Metadata | Details |
| :--- | :--- |
| **Auditor** | Staff Product Manager (PRD Author) |
| **Baseline Spec** | `docs/PRD.md` (v1.0 MVP Specification) |
| **Audit Scope** | `packages/shared`, `apps/api` (Database Abstraction + NestJS REST API), `apps/web` (Signal Rail React PWA), `api/` (Vercel Serverless Entry), `scripts/mutation-test.mjs` |
| **Final Verdict** | **PASS — Approved for Founder Review & Demo** (40/40 PRD functional requirements, 17/17 edge-case invariants, 8/8 key screens, 39/39 automated tests, 31/31 mutants killed — 100.0% kill rate) |

---

## 1. Empirical Execution Evidence (Current Verified Build)

All checks below reflect the verified production-ready codebase across all three workspaces (`@splitwiser/shared`, `@splitwiser/api`, `@splitwiser/web`):

### 1.1 Typecheck & Production Build
- `npm run typecheck` — **PASS (EXIT 0)** (`@splitwiser/shared`, `@splitwiser/api`, `@splitwiser/web` — 0 TypeScript errors)
- `npm run build` — **PASS (EXIT 0)**:
  - `@splitwiser/shared`: `tsc -p tsconfig.json` succeeded
  - `@splitwiser/api`: `tsc -p tsconfig.json` succeeded
  - `@splitwiser/web`: `vite build` succeeded (`dist/index.html ~0.9 kB`, `CSS ~40 kB`, `JS ~430 kB` — clean production bundle with zero build errors)

### 1.2 Automated Test Suites (39/39 Passing)
- `npm run test --workspace=@splitwiser/shared` — **11 / 11 PASS (0 fail)** (`packages/shared/test/shared.test.ts`):
  1. `canonicalizeEmail trims whitespace and lowercases (FR-AUTH-02)`
  2. `currency formatting and parsing obey ISO minor-unit exponents without floats` (including explicit comma-decimal rejection `"4,05"`, `"1,000"`, `"1,000.50"`, `",50"`, negative-value rejection, and single-entry `MAX_AMOUNT_MINOR = 10^12` minor-unit bounds across 0/2/3-decimal currencies)
  3. `Equal split of $10.00 / 3 distributes extra penny deterministically (FR-EXP-06)`
  4. `Exact, Percentage, and Shares split modes preserve exact integer sum` (including negative guards for invalid percentages, mismatched exact amounts, and all-zero shares)
  5. `validatePayers enforces sum(paid) === totalAmount and allows multi-payer`
  6. `Debt simplification minimizes transfers and maintains strict balance invariance (FR-BAL-03)` (including exact subset-partition DP 3-transfer proof vs. greedy 4-transfer case)
  7. `computeGroupBalances isolates currencies and ignores pending settlements & deleted expenses`
  8. `Pairwise mode preserves exact minor-unit net parity and deterministic transfers on multi-payer splits (FR-BAL-04)` (including uneven `P1=50, P2=50; A=33, B=33, C=34` and 5-way multi-payer determinism)
  9. `Debt simplification handles 64-bit minor units above Int32 max without overflow (PRD Sec 7)`
  10. `generateExpenseId and isValidExpenseId produce and validate canonical exp_<24 hex> IDs (FR-EXP-06)`
  11. `computeGroupBalances isolates corrupted/imbalanced currencies so healthy currencies keep working (FR-BAL-01)`

- `npm run test:api --workspace=@splitwiser/api` — **14 / 14 PASS (0 fail)** (`apps/api/test/api.test.ts` — NestJS HTTP End-to-End Integration Suites):
  1. `exposes /api/health, /api/currencies, and guards protected routes with 401`
  2. `enforces email+password bcrypt auth, mandatory email verification gate, zero passwordHash exposure, and single-use / expired verification tokens`
  3. `supports zero-leakage INVITED -> ACTIVE inheritance via both register+verify-email and accept-invite with password`
  4. `supports forgot-password (zero enumeration), reset-password with full session revocation, and login rate limiting` (multi-dimensional across `(email, ip, device)`, `(email, ip)`, `(email, device)`, per-device, per-IP, and global per-email ceiling, plus `HttpOnly sw_device` cookie)
  5. `supports all 4 split modes, penny rounding, multi-payer where payer owes 0, Edit History diffs, 409 optimistic lock conflict, and soft-delete + restore`
  6. `enforces FR-PAY-04 strict shared-group privacy boundary on payout details, including immediate revocation after leaving`
  7. `requires explicit consent before ACTIVE users join a group, blocking payout harvesting, expenses, and settlements while PENDING (FR-PAY-04)`
  8. `enforces two-sided settlement state machine, blocks self-confirmation, handles idempotency, INVITED settlement emails, and FR-GRP-04 leave-group guardrails`
  9. `enforces settlement idempotency payload parity, initiator ownership, and concurrent retry safety (409 IDEMPOTENCY_KEY_MISMATCH)`
  10. `toggles Simplify Debts ON/OFF without mutating expenses or balances, and enforces archived read-only mode`
  11. `supports seeded demo data and /api/dev/demo-login with real sessions`
  12. `preserves client-supplied expense id for preview-to-save Largest Remainder parity and rejects invalid or duplicate ids (FR-EXP-06)` (including single-entry max amount guard `AMOUNT_TOO_LARGE`)
  13. `isolates corrupted currency ledger faults so healthy currencies keep loading across /groups, /groups/:id, and /groups/:id/balances (FR-BAL-01)`
  14. `survives ephemeral DB session loss via HMAC-signed stateless fallback while enforcing signature, logout revocation, and password-reset invalidation` (verifies `sws1.` signed cookie, `Cache-Control: no-store`, cold-start re-hydration, cross-container continuity, tampered signature `401 SESSION_EXPIRED`, logout replay block, and `pvh` rotation on password reset)

- `npm run test:db --workspace=@splitwiser/api` — **14 / 14 PASS (0 fail)** (`apps/api/test/database.test.ts` — Hexagonal Persistence & Migration Contract Tests):
  1. `applies migrations idempotently and passes healthCheck`
  2. `throws an actionable error for postgres driver stub`
  3. `integrates seamlessly with NestJS DI via DatabaseModule.forRoot()`
  4. `rolls back ACID transactions on thrown error and supports nested savepoints`
  5. `serializes concurrent async transactions without nested-BEGIN collisions`
  6. `enforces canonical email uniqueness and INVITED -> ACTIVE user activation`
  7. `enforces single-use Magic Link consumption, expiry, rate limiting, and session lifecycle`
  8. `enforces optimistic concurrency locks on expense updates, soft-delete, and append-only revisions`
  9. `enforces settlement idempotency key uniqueness and terminal immutability`
  10. `enforces FR-PAY-04 usersShareActiveGroup privacy boundary and atomic preferred payout swap`
  11. `seeds realistic demo data idempotently with valid multi-currency zero-sum balances` (including deterministic bcrypt hash parity for `demo1234`)
  12. `supports password auth credentials, DTO isolation, verification, reset, and purpose-filtered rate limits`
  13. `upgrades a Migration 001 SQLite database cleanly through Migrations 002 and 003 preserving rows & backfilling defaults`
  14. `enforces consent-based group invitations and blocks payout sharing until accepted by active users`

### 1.3 Mutation Testing (`npm run test:mutate` — 31/31 KILLED, 100.0% Score)

| ID | PRD Ref | Layer | Mutation Injected | Result | Killing Suite |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **M01** | `FR-EXP-06` | shared | Drop Largest Remainder extra-penny distribution | **KILLED** | `shared.test.ts` #3 |
| **M02** | `FR-EXP-04` | shared | Bypass multi-payer `sum(paid) === totalAmount` guard | **KILLED** | `shared.test.ts` #5 |
| **M03** | `FR-EXP-05` | shared | Bypass percentage `sum === 100.00%` (`10000 bps`) validation | **KILLED** | `shared.test.ts` #4 |
| **M04** | `FR-SET-03 / FR-BAL-01` | shared | Allow `PENDING_CONFIRMATION` settlements to mutate confirmed balances | **KILLED** | `shared.test.ts` #7 |
| **M05** | `FR-EXP-08` | shared | Include soft-deleted expenses in net balance calculations | **KILLED** | `shared.test.ts` #7 |
| **M06** | `FR-BAL-03` | shared | Disable exact subset-partition DP in debt simplification | **KILLED** | `shared.test.ts` #6 |
| **M07** | `FR-AUTH-02` | shared | Remove lowercase normalization in `canonicalizeEmail()` | **KILLED** | `shared.test.ts` #1 |
| **M08** | `FR-SYNC-02` | database | Disable SQLite optimistic concurrency version lock on expense updates | **KILLED** | `database.test.ts` #8 |
| **M09** | `FR-AUTH-01` | database | Drop `used_at IS NULL` single-use guard in token `consume()` | **KILLED** | `database.test.ts` #7 |
| **M10** | `FR-PAY-04` | database | Ignore member `left_at IS NULL` in `usersShareActiveGroup()` privacy check | **KILLED** | `database.test.ts` #10 |
| **M11** | `FR-PAY-04` | api | Bypass `403 Forbidden` shared-group payout privacy guard in `PayoutsService` | **KILLED** | `api.test.ts` #6 |
| **M12** | `FR-SET-02` | api | Allow settlement initiator to self-confirm in `SettlementsService` | **KILLED** | `api.test.ts` #8 |
| **M13** | `FR-GRP-04` | api | Bypass leave/remove member balance & pending settlement guardrail | **KILLED** | `api.test.ts` #8 |
| **M14** | `FR-HIST-02` | api | Omit field-level before/after diffs when recording expense edit revisions | **KILLED** | `api.test.ts` #5 |
| **M15** | `FR-AUTH-04` | api | Break automatic `INVITED → ACTIVE` inheritance during email verification | **KILLED** | `api.test.ts` #3 |
| **M16** | `FR-GRP-05` | api | Bypass archived group read-only enforcement in `GroupsService` | **KILLED** | `api.test.ts` #10 |
| **M17** | `FR-BAL-04` | shared | Corrupt multi-payer pairwise transfer matching by 1 minor unit | **KILLED** | `shared.test.ts` #8 |
| **M18** | `PRD Sec 7` | shared | Regress 64-bit `BigInt64Array` subset sums back to 32-bit `Int32Array` | **KILLED** | `shared.test.ts` #9 |
| **M19** | `FR-EXP-06` | api | Ignore client-supplied `expenseId` in `createExpense()` (breaks preview-to-save parity) | **KILLED** | `api.test.ts` #12 |
| **M20** | `FR-EXP-06` | shared | Silently strip commas in `parseToMinorUnits()` (corrupts `$4,05` into `$405.00`) | **KILLED** | `shared.test.ts` #2 |
| **M21** | `FR-BAL-01` | shared | Disable per-currency fault isolation in `computeGroupBalances()` | **KILLED** | `shared.test.ts` #11 |
| **M22** | `FR-BAL-04` | shared | Flip deterministic multi-payer debtor tie-breaking sort order | **KILLED** | `shared.test.ts` #8 |
| **M23** | `FR-AUTH-01` | api | Bypass mandatory email verification gate in `AuthService.login()` | **KILLED** | `api.test.ts` #2 |
| **M24** | `FR-AUTH-01` | api | Bypass bcrypt password verification in `AuthService.login()` | **KILLED** | `api.test.ts` #2 |
| **M25** | `FR-AUTH-06` | api | Skip revoking existing sessions during `AuthService.resetPassword()` | **KILLED** | `api.test.ts` #4 |
| **M26** | `FR-SET-01` | api | Bypass settlement payload verification on `idempotencyKey` replay | **KILLED** | `api.test.ts` #9 |
| **M27** | `FR-AUTH-01 / PRD Sec 7` | api | Bypass `(email, device)` login rate limit in `AuthService.enforceLoginRateLimit()` | **KILLED** | `api.test.ts` #4 |
| **M28** | `FR-PAY-04` | database | Bypass `invite_status = 'ACCEPTED'` check in `usersShareActiveGroup()` | **KILLED** | `api.test.ts` #7 |
| **M29** | `FR-PAY-04 / FR-GRP-03` | api | Allow `PENDING` group invitees into `ExpensesService.createExpense()` before consent | **KILLED** | `api.test.ts` #7 |
| **M30** | `FR-AUTH-01 / FR-AUTH-06` | api | Bypass HMAC-SHA256 signature verification in `verifySignedSessionToken()` | **KILLED** | `api.test.ts` #14 |
| **M31** | `FR-EXP-06 / PRD Sec 7` | api | Bypass single-entry `MAX_AMOUNT_MINOR` validation in `ExpensesService.validateAndComputeExpense()` | **KILLED** | `api.test.ts` #12 |

### 1.4 Database Abstraction Isolation Scan
Recursive scan of `apps/api/src/**/*.ts` for `node:sqlite|DatabaseSync` returned matches **exclusively** inside `apps/api/src/database/adapters/sqlite/`:
- `connection.ts`, `error-mapper.ts`, `sqlite.provider.ts`
- `migrations/001_initial_schema.ts`, `migrations/002_password_auth.ts`, `migrations/003_group_member_invites.ts`, `migrations/index.ts`, `migrations/types.ts`
- `repositories/group.repository.ts`, `repositories/payout-method.repository.ts`
- **Zero** SQLite or raw SQL imports exist in `interfaces/`, NestJS services, guards, or controllers.

---

## 2. Review-Driven Defects & Hardening Verified Closed

| # | Area | Issue Identified | Resolution Verified |
| :---: | :--- | :--- | :--- |
| **1** | Accounting Math | Multi-payer pairwise rounding (`simplifyDebts = OFF`) drifted by `±1` minor unit on uneven splits (`P1=50, P2=50; A=33, B=33, C=34`). | **CLOSED** — `packages/shared/src/balances.ts` matches deterministic single-expense net deltas (`paid - owed`); locked by `shared.test.ts` #8 and Mutants `M17`, `M22`. |
| **2** | Accounting Math | `Int32Array` subset sums in `simplifyDebtsForCurrency` risked 32-bit wraparound overflow above `2,147,483,647` minor units. | **CLOSED** — Upgraded to `BigInt64Array`; locked by `shared.test.ts` #9 and Mutant `M18`. |
| **3** | Accounting Math | Preview vs. save penny tie-break drift on Largest Remainder splits, silent stripping of comma decimals (`"4,05"` → `$405.00`), and unbounded single-entry amounts. | **CLOSED** — Client generates canonical `draftExpenseId` (`exp_<24 hex>`) persisted by API (`M19`), `parseToMinorUnits()` explicitly rejects commas (`M20`) and negatives, and single-entry `MAX_AMOUNT_MINOR` (`10^12` minor units) is enforced with readable `400 AMOUNT_TOO_LARGE` errors across `@splitwiser/shared`, `ExpensesService` (create & edit), `SettlementsService`, and live frontend validation (`M31`). |
| **4** | Resilience & UI | A single corrupted currency row could crash healthy currencies; archived unsettled badge missing; `ErrorBoundary` did not reset on navigation; mobile bottom bar could overlap workspace; semantic CSS tokens needed consolidation. | **CLOSED** — Per-currency balance fault isolation (`M21`), `"Has unsettled balances"` badge, `ErrorBoundary` `resetKey` (`userId:activeSection:selectedGroupId`), semantic Signal Rail CSS tokenization (green = owed to you, coral/red = you owe), and explicit mobile CSS Grid row placement (`grid-row: 1 / 2 / 3`) with safe-area sizing. |
| **5** | Auth & Rate Limiting | Passwordless Magic Link-only auth caused cross-browser/PWA/incognito friction; login needed multi-dimensional brute-force protection and zero-enumeration Forgot Password. | **CLOSED** — Migrated (`002_password_auth.ts`) to Email + bcrypt Password, mandatory 24-hour Email Verification gate (`M23`, `M24`), 7-day `Accept Invite & Set Password`, zero-enumeration 15-minute Forgot/Reset Password with full session revocation (`M25`), and multi-dimensional `(email, ip, device)` rate limiting (`M27`). |
| **6** | Privacy & Consent | Adding an existing `ACTIVE` user directly into a group could expose their payment details or trap them in unsolicited expenses before consent. | **CLOSED** — Added `003_group_member_invites.ts` (`invite_status = PENDING` / `ACCEPTED` / `DECLINED`) blocking payment-detail access (`403 FORBIDDEN_PAYOUT`, `M28`) and expense/settlement participation (`400 MEMBER_INVITE_PENDING`, `M29`) until explicit acceptance. |
| **7** | Settlement Safety | Reusing a settlement `idempotencyKey` with modified payload fields could silently return a mismatched settlement. | **CLOSED** — Enforced strict payload & initiator verification (`409 IDEMPOTENCY_KEY_MISMATCH`, `M26`) with automatic client refresh and key rotation. |
| **8** | Serverless Sessions | Ephemeral `/tmp/splitwiser.db` cold starts and multi-container routing on Vercel dropped in-DB session rows, bouncing users back to login. | **CLOSED** — Implemented HMAC-SHA256 signed `sws1.` `HttpOnly` session cookies bound to password-hash version (`pvh`) + logout revocation (`M30`), `Cache-Control: no-store` on `/api/*`, deterministic demo bcrypt hash parity, and atomic post-login group loading (`api.test.ts` #14). |
| **9** | UX Polish & Docs Sync | Pre-submission audit flagged silent comma-key suppression, Tailwind v4 cascade layer overlaps, small-screen spacing edge cases, hosted-preview email clarity, duplicate Simplify Debts toggle, missing per-person math table, and stale doc labels (`ledger`, `Payout Methods`, `Pairwise`, `Transaction Details`). | **CLOSED** — Fixed comma-input validation, Tailwind v4 `@layer` scoping, and 320px responsive QA; added honest hosted-preview notices + quick demo jump on Sign In, per-person `Paid − Share ± Confirmed Repayments = Net` table inside `"How is this calculated?"`, single Simplify Debts toggle, Bank Transfer auto-selection on payment card click, and 100% rubric/label sync across `docs/app-roles.md`, `docs/user-stories.md`, and `README.md`. |

---

## 3. PRD Requirements & Scope Verification Summary

- **Functional Requirements (`40/40 PASS`):** `FR-AUTH-01..07`, `FR-GRP-01..05`, `FR-EXP-01..08`, `FR-HIST-01..04`, `FR-BAL-01..05`, `FR-PAY-01..05`, `FR-SET-01..06`, `FR-SYNC-01..04`.
- **Edge-Case Matrix (`17/17 PASS`):** All 17 PRD Section 5 invariants verified in code, automated tests, and mutation suite.
- **Explicit Non-Goals Respected (`PASS`):** Zero social OAuth / SMS OTP, zero manual placeholder claiming, zero WebSockets/SSE, zero FX conversion, zero paywalls/ads, `/api/dev/*` returns `404` when `NODE_ENV=production`.
- **Signal Rail UI & PWA (`PASS`):** All 8 Key Screens implemented in Signal Rail with semantic CSS design tokens (`#131A2B` rail, `#F6F8FB` ground, flat `1px` ruled `#FFFFFF` panels with zero card shadows, `#2563EB` accent, green owed-to-you / coral-red you-owe semantics, `tabular-nums`, `4px` Paid-vs-Owed strips, `>= 44px` mobile tap targets, explicit mobile CSS Grid `grid-row: 1 / 2 / 3` layout with safe-area bottom nav), plus `manifest.webmanifest`, `icon.svg`, `sw.js`, and live offline detection banner.
- **Production Deployment Note:** For durable multi-user production hosting beyond the Vercel serverless preview (where `/tmp/splitwiser.db` resets expense and settlement writes on cold start while signed `HttpOnly` sessions remain continuous), attach a real SMTP/transactional email provider to `EMAIL_PROVIDER`, enable host/column encryption for `payout_methods`, configure a strong `SESSION_SECRET`, and swap `DB_DRIVER=postgres` using the adapter contract documented in `docs/DATABASE_ARCHITECTURE.md`.

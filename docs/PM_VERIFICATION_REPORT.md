# SplitWiser MVP — Staff PM Empirical Verification Report

| Metadata | Details |
| :--- | :--- |
| **Auditor** | Staff Product Manager (PRD Author) |
| **Baseline Spec** | `docs/PRD.md` (v1.0 MVP Specification) |
| **Audit Scope** | `packages/shared`, `apps/api` (Database Abstraction + NestJS REST API), `apps/web` (Signal Rail React PWA), `scripts/mutation-test.mjs` |
| **Final Verdict** | **PASS — Approved for Founder Review & Demo** (40/40 PRD functional requirements, 16/16 edge-case invariants, 8/8 key screens, 5/5 audit defects closed) |

---

## 1. Empirical Execution Evidence (Post-Remediation)

All commands below were executed against the final codebase after closing every defect caught in the initial PM audit:

### 1.1 Typecheck & Production Build
- `npm run typecheck` — **EXIT 0** (`@splitwiser/shared`, `@splitwiser/api`, `@splitwiser/web` — 0 TypeScript errors)
- `npm run build` — **EXIT 0**:
  - `@splitwiser/shared`: `tsc -p tsconfig.json` succeeded
  - `@splitwiser/api`: `tsc -p tsconfig.json` succeeded
  - `@splitwiser/web`: `vite build` succeeded (`dist/index.html 0.91 kB`, `CSS 30.76 kB / 7.14 kB gzip`, `JS 380.16 kB / 106.06 kB gzip`)

### 1.2 Automated Test Suites (27/27 Passing)
- `npm run test --workspace=@splitwiser/shared` — **9 / 9 PASS (0 fail)**
  1. `canonicalizeEmail trims whitespace and lowercases (FR-AUTH-02)`
  2. `currency formatting and parsing obey ISO minor-unit exponents without floats`
  3. `Equal split of $10.00 / 3 distributes extra penny deterministically (FR-EXP-06)`
  4. `Exact, Percentage, and Shares split modes preserve exact integer sum` (including negative guards for invalid percentages, mismatched exact amounts, and all-zero shares)
  5. `validatePayers enforces sum(paid) === totalAmount and allows multi-payer`
  6. `Debt simplification minimizes transfers and maintains strict balance invariance (FR-BAL-03)` (including exact subset-partition DP 3-transfer proof vs greedy 4-transfer case)
  7. `computeGroupBalances isolates currencies and ignores pending settlements & deleted expenses`
  8. `Pairwise mode preserves exact minor-unit net parity on uneven multi-payer splits (FR-BAL-04)`
  9. `Debt simplification handles 64-bit minor units above Int32 max without overflow (PRD Sec 7)`
- `npm run test --workspace=@splitwiser/api` — **18 / 18 PASS (0 fail)**
  - **7 NestJS End-to-End HTTP Integration Suites** (`apps/api/test/api.test.ts`): health/currencies/401 guard, canonical Magic Link + single-use + expired recovery + rate limit + zero-leakage multi-group `INVITED → ACTIVE` inheritance, 4 split modes + penny rounding + multi-payer payer-owes-0 + Edit History diffs + `409 CONFLICT_VERSION` + soft-delete/restore, `FR-PAY-04` `403 FORBIDDEN_PAYOUT` + revocation on leave, two-sided settlement confirmation + self-confirm `403` + idempotency + `INVITED` settlement Magic Link + `FR-GRP-04` leave guardrails, Simplify Debts view-only toggle + archived read-only mode, seeded demo + `/api/dev/demo-login`.
  - **11 Hexagonal Persistence Contract Tests** (`apps/api/test/database.test.ts`): idempotent migrations, Postgres driver stub guard, NestJS `DatabaseModule.forRoot()` DI boot, ACID rollback + nested savepoints, 12 concurrent serialized async transactions, canonical email uniqueness, single-use Magic Link race condition + sessions, optimistic concurrency locks + append-only `expense_revisions` triggers, settlement idempotency + immutability triggers, `usersShareActiveGroup` + atomic preferred payout swap, idempotent demo seed with zero-sum verification.

### 1.3 Mutation Testing (`npm run test:mutate` — 18/18 KILLED, 100.0% Score)

| ID | PRD Ref | Layer | Mutation Injected | Result | Killing Test |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **M01** | `FR-EXP-06` | shared | Drop Largest Remainder extra-penny distribution | **KILLED** | `shared.test.ts` #3 |
| **M02** | `FR-EXP-04` | shared | Bypass multi-payer `sum(paid) === totalAmount` guard | **KILLED** | `shared.test.ts` #5 |
| **M03** | `FR-EXP-05` | shared | Bypass percentage `sum === 100.00%` validation | **KILLED** | `shared.test.ts` #4 |
| **M04** | `FR-SET-03` | shared | Allow `PENDING_CONFIRMATION` settlements to mutate balances | **KILLED** | `shared.test.ts` #7 |
| **M05** | `FR-EXP-08` | shared | Include soft-deleted expenses in balances | **KILLED** | `shared.test.ts` #7 |
| **M06** | `FR-BAL-03` | shared | Disable exact subset-partition DP in debt simplification | **KILLED** | `shared.test.ts` #6 |
| **M07** | `FR-AUTH-02` | shared | Remove lowercase normalization in `canonicalizeEmail()` | **KILLED** | `shared.test.ts` #1 |
| **M08** | `FR-SYNC-02` | database | Disable SQLite optimistic concurrency version lock | **KILLED** | `database.test.ts` #8 |
| **M09** | `FR-AUTH-01` | database | Drop `used_at IS NULL` single-use guard in `magicLinks.consume()` | **KILLED** | `database.test.ts` #7 |
| **M10** | `FR-PAY-04` | database | Ignore `left_at IS NULL` in `usersShareActiveGroup()` | **KILLED** | `database.test.ts` #10 |
| **M11** | `FR-PAY-04` | api | Bypass `403 FORBIDDEN_PAYOUT` check in `PayoutsService` | **KILLED** | `api.test.ts` #4 |
| **M12** | `FR-SET-02` | api | Allow settlement initiator to self-confirm | **KILLED** | `api.test.ts` #5 |
| **M13** | `FR-GRP-04` | api | Bypass leave/remove member balance & pending guardrail | **KILLED** | `api.test.ts` #5 |
| **M14** | `FR-HIST-02` | api | Omit field-level before/after diffs on expense edit | **KILLED** | `api.test.ts` #3 |
| **M15** | `FR-AUTH-04` | api | Break automatic `INVITED → ACTIVE` inheritance on Magic Link verify | **KILLED** | `api.test.ts` #2 |
| **M16** | `FR-GRP-05` | api | Bypass archived group read-only enforcement | **KILLED** | `api.test.ts` #6 |
| **M17** | `FR-BAL-04` | shared | Corrupt multi-payer pairwise transfer matching by 1 minor unit | **KILLED** | `shared.test.ts` #8 |
| **M18** | `PRD Sec 7` | shared | Regress 64-bit `BigInt64Array` subset sums back to 32-bit `Int32Array` | **KILLED** | `shared.test.ts` #9 |

### 1.4 Database Abstraction Isolation Scan
Recursive scan of `apps/api/src/**/*.ts` for `node:sqlite|DatabaseSync` returned matches **exclusively** inside `apps/api/src/database/adapters/sqlite/`:
- `connection.ts`, `error-mapper.ts`, `sqlite.provider.ts`, `migrations/001_initial_schema.ts`, `migrations/index.ts`, `migrations/types.ts`, `repositories/group.repository.ts`, `repositories/payout-method.repository.ts`.
- **Zero** SQLite or raw SQL imports exist in `interfaces/`, NestJS services, guards, or controllers.

---

## 2. Defects Caught by Initial PM Audit & Verified Closed

| # | Severity | Defect Identified by PM | Resolution Verified |
| :---: | :--- | :--- | :--- |
| **1** | High | Multi-payer pairwise rounding (`simplifyDebts = OFF`) drifted by `±1` minor unit on uneven splits (`P1=50, P2=50; A=33, B=33, C=34`). | **CLOSED** — `packages/shared/src/balances.ts:221-257` matches exact single-expense net deltas (`paid - owed`); locked by `shared.test.ts` #8 and Mutant `M17`. |
| **2** | Medium | `Int32Array` subset sums in `simplifyDebtsForCurrency` risked 32-bit wraparound overflow above `2,147,483,647` minor units. | **CLOSED** — Upgraded to `BigInt64Array` (`balances.ts:126-144`); locked by `shared.test.ts` #9 and Mutant `M18`. |
| **3** | Medium | Archived groups with unsettled balances did not display `"Has unsettled balances"` badge (`FR-GRP-05`). | **CLOSED** — Added badge in `apps/web/src/components/NavRail.tsx:87-93` and `apps/web/src/components/GroupWorkspace.tsx:386-389`. |
| **4** | Low | Per-IP rate limiting was missing alongside per-email rate limiting on `POST /api/auth/magic-link` (`PRD Sec 7`). | **CLOSED** — Added sliding-window per-IP rate limiting in `apps/api/src/auth/auth.controller.ts:27-35` and `apps/api/src/auth/auth.service.ts:43-80`. |
| **5** | Low | Unused `memberIds` property passed to `computeGroupBalances()` in `apps/api/test/database.test.ts`. | **CLOSED** — Removed unused property (`apps/api/test/database.test.ts:694-698`). |

---

## 3. PRD Requirements & Scope Verification Summary

- **Functional Requirements (`40/40 PASS`):** `FR-AUTH-01..07`, `FR-GRP-01..05`, `FR-EXP-01..08`, `FR-HIST-01..04`, `FR-BAL-01..05`, `FR-PAY-01..05`, `FR-SET-01..06`, `FR-SYNC-01..04`.
- **Edge-Case Matrix (`16/16 PASS`):** All 16 PRD Section 5 invariants verified in code and automated tests.
- **Explicit Non-Goals Respected (`PASS`):** Zero passwords/Google OAuth, zero manual placeholder claiming, zero WebSockets/SSE, zero FX conversion, zero paywalls/ads, `/api/dev/*` returns `404` when `NODE_ENV=production`.
- **Signal Rail UI & PWA (`PASS`):** All 8 Key Screens implemented faithfully in Signal Rail (`#131A2B` rail, `#F6F8FB` ground, flat `1px` ruled `#FFFFFF` panels with zero card shadows, `#2563EB` accent, `tabular-nums`, `4px` Paid-vs-Owed strips, `>= 44px` mobile tap targets), plus `manifest.webmanifest`, `icon.svg`, `sw.js`, and live offline detection banner.
- **Production Deployment Note:** For production hosting beyond local demo, attach a real SMTP/transactional email provider to `EMAIL_PROVIDER`, enable host/column encryption for `payout_methods`, and swap `DB_DRIVER=postgres` using the adapter contract documented in `docs/DATABASE_ARCHITECTURE.md`.

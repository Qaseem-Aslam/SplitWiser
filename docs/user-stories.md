# User Stories & Acceptance Criteria

Every user story below serves a specific job in [`docs/jobs-to-be-done.md`](./jobs-to-be-done.md), uses an exact role from [`docs/app-roles.md`](./app-roles.md), and is honestly marked **`Implemented`** or **`Not implemented`** against the current codebase.

## Traceability Summary

| Story | Role | Job | Status |
| :--- | :--- | :--- | :--- |
| **S-1** | Group Organizer | J-1 | Implemented |
| **S-2** | Group Organizer | J-2 | Implemented |
| **S-3** | Accepted Group Member | J-3 | Implemented |
| **S-4** | Accepted Group Member | J-4 | Implemented |
| **S-5** | Accepted Group Member | J-5 | Implemented |
| **S-6** | Accepted Group Member | J-6 | Implemented |
| **S-7** | Pending Group Invitee | J-7 | Implemented |
| **S-8** | Invited Non-User (Unregistered Friend) | J-8 | Implemented |
| **S-9** | Group Organizer | J-9 | Implemented |
| **S-10** | Accepted Group Member | J-10 | Not implemented |
| **S-11** | Group Organizer | J-11 | Not implemented |
| **S-12** | Accepted Group Member | J-12 | Not implemented |
| **S-13** | Accepted Group Member | J-12 | Not implemented |
| **S-14** | Group Organizer | J-12 | Not implemented |

---

## Implemented Stories

### User Story S-1 (serves J-1, Implemented)
As a **Group Organizer**, I want to create a multi-currency group, invite registered or unregistered friends by email immediately, and manage member invitations without typo hijacking, so that we can start tracking shared expenses right away.

**Acceptance Criteria:**
- **Normal flow (group creation & unregistered invite):** Given I am signed in as an `ACTIVE` user, when I create a group named `"Lisbon Trip"` with default currency `EUR`, `Simplify Debts = ON`, and add an unregistered friend `"  Omar@Example.COM "` with display name `"Omar"`, then the group is created immediately, the email is canonicalized to `omar@example.com`, an `INVITED` user record (`password_hash = null`, `email_verified_at = null`) is created with a 7-day invite link, and I can immediately log expenses splitting costs with Omar.
- **Invalid input (malformed email):** Given I am adding a member to a group, when I submit an invalid email such as `"not-an-email"` or `"a@b"`, then the request is rejected with a `400` validation error and no member or invite is created.
- **Boundary / duplicate canonical email:** Given `"omar@example.com"` is already in the group, when I attempt to add `"  OMAR@example.com  "`, then canonical normalization matches the existing member and prevents duplicate membership rows.
- **Carrying on after a typo or unwanted pending invite:** Given I mistyped an unregistered friend's email, when I inspect group settings, then there is no in-place email rename; instead I can add the correct email, reassign affected expenses, and remove the mistyped `INVITED` member once their balance is zero. Likewise, if I invited an existing `ACTIVE` user whose invitation is still `PENDING`, I can cancel that pending invitation at any time.

---

### User Story S-2 (serves J-2, Implemented)
As a **Group Organizer**, I want to log single-payer and multi-payer expenses across Equal, Exact, Percentage, and Shares split modes with exact integer currency math and strict input validation, so that every participant's share is exact and previewed pennies match the saved ledger.

**Acceptance Criteria:**
- **Normal flow (3-tap equal split & all 4 split modes):** Given I open `+ Add Expense` inside a group, when I enter amount `45.00` and title `"Airport Taxi"`, then it defaults to paid 100% by me, split equally among accepted/unregistered active members in the group's default currency, and saves cleanly; switching to **Exact**, **Percentage**, or **Shares** and selecting multiple payers persists exact integer minor-unit `payers[]` and `splits[]` summing strictly to `total_amount`.
- **Invalid input (commas in monetary amounts):** Given I type `"4,05"` in an amount field (such as a European comma decimal), when I attempt to preview or save the expense, then parsing rejects it with `"Commas are not supported. Use a dot (.) for decimals, e.g., 4.05."` instead of silently stripping the comma and saving `$405.00`.
- **Invalid input (zero/negative amounts & split math mismatches):** Given I enter a total amount of `0` or `-10`, OR enter Exact splits whose sum does not equal `total_amount`, OR enter Percentages whose sum does not equal `100.00%`, OR enter `0` for every participant's weight in Shares mode (division-by-zero equivalent), OR provide payer amounts not summing to `total_amount`, when I submit, then validation blocks submission with a clear error message and writes nothing to the ledger.
- **Boundary value (Largest Remainder penny parity between preview and save):** Given I log a `$10.00` (`1000` minor units) expense split equally 3 ways, when the Add Expense sheet previews `334`, `333`, `333` using a client-generated canonical `draftExpenseId` (`exp_<24 hex chars>`) and I tap Save, then the server persists that exact `draftExpenseId` and computes the identical deterministic hash tie-break so the saved shares match the live preview down to the exact person receiving `$3.34`.
- **Boundary value (zero-decimal & high-denomination 64-bit currencies):** Given I log a `JPY` or `KRW` expense, when I enter `1200.5`, then it is rejected because `JPY`/`KRW` allow `0` decimal places, while `1200` saves as `1200` minor units (`¥1,200`). Given a high-denomination currency (`PKR`, `IDR`, or `VND`) accumulates member balances exceeding the 32-bit signed integer limit (`> 2,147,483,647` minor units), when balances and debt simplification run, then `BigInt64Array` subset sums compute exact results with zero 32-bit wraparound overflow.
- **Boundary value (single-entry maximum amount & negative input):** Given the single-entry cap `MAX_AMOUNT_MINOR = 1,000,000,000,000` minor units (e.g., `$10,000,000,000.00` USD, `¥1,000,000,000,000` JPY, `KD 1,000,000,000.000` KWD), when I enter the exact maximum (`10000000000` USD), then parsing and saving succeed; when I enter any larger amount (such as `10000000000.01` USD or `1000000000001` JPY), then both the live form validation and the API (create and edit) reject it with `400 AMOUNT_TOO_LARGE` and `"Amount is too large. The maximum for a single entry is <formatted max>."`, while negative inputs display `"Amount must be greater than zero."`.

---

### User Story S-3 (serves J-3, Implemented)
As an **Accepted Group Member**, I want to edit, soft-delete, and restore shared expenses with an immutable field-level Edit History and optimistic concurrency protection, so that every change is transparent and concurrent edits never silently overwrite each other.

**Acceptance Criteria:**
- **Normal flow (edit & field-level audit diff):** Given an existing expense at `version = 1`, when I edit its total from `€100.00` to `€105.00` and update a payer share, then the expense increments to `version = 2`, displays an `"Edited"` indicator on the feed, and appends an immutable `ExpenseRevision` (`UPDATED`) visible directly on Transaction Details showing my name, UTC timestamp, and exact before → after field diffs.
- **Normal flow (soft-delete & restore):** Given an active expense contributing to group balances, when I soft-delete it, then it is immediately excluded from balances and simplified debts while recording a `DELETED` revision; when any accepted member taps **Restore**, it returns to active balances and appends a `RESTORED` revision.
- **Carrying on after an error (`409 Conflict` concurrent edit):** Given two members open the same expense at `version = 2` and Member A saves first (bumping it to `version = 3`), when Member B submits their edit with `expected_version = 2`, then the server rejects the write with `409 Conflict` returning the latest `v3` expense state, and Member B sees a reload banner (*"Updated by [Editor]..."*) so they can reload `v3` and re-apply their change without silent data loss.

---

### User Story S-4 (serves J-4, Implemented)
As an **Accepted Group Member**, I want to view isolated per-currency net balances, switch between Simplified Debts and Pairwise balances, expand "How is this calculated?", and keep healthy currencies usable even if a single currency or view encounters a fault, so that I always know the exact repayments needed.

**Acceptance Criteria:**
- **Normal flow (isolated currencies & explainable simplification):** Given a group has active `USD` and `EUR` expenses, when I view the Balances tab, then `USD` and `EUR` balances are calculated and displayed completely independently (never FX-converted), each currency's net balances sum to exact `0`, and every simplified transfer includes an expandable `"How is this calculated?"` breakdown of each member's net balance.
- **Boundary value (exact DP for `<= 12` vs. deterministic greedy fallback for `> 12`):** Given `simplify_debts = ON` in a currency with `<= 12` non-zero members, when transfers are computed, then exact subset-partition dynamic programming returns the global minimum number of transfers. Given a large group with `> 12` non-zero members in a currency, when transfers are computed, then the engine falls back to a deterministic greedy matcher that guarantees `<= M - 1` transfers, zero cycles, and 100% exact outgoing/incoming net sums.
- **Boundary value (multi-payer pairwise matching):** Given `simplify_debts = OFF` and a single `$100` 5-way equal expense (`$20` each) paid `$60` by Alice and `$40` by Bob, when pairwise transfers are computed, then single-expense net deltas match deterministically into 3 clean transfers (two debtors owe Alice `$20` each; one debtor owes Bob `$20`) with exact minor-unit parity.
- **Carrying on after a fault (per-currency ledger fault isolation):** Given one currency's historical rows in a group (e.g., `EUR`) fail the zero-sum integrity check while another currency (`USD`) is valid, when group balances are computed, then `EUR` surfaces an isolated data-issue banner without crashing the response, and `USD` balances, expenses, and settlements continue working normally.
- **Carrying on after a UI error (`ErrorBoundary` route reset):** Given a runtime rendering error occurs inside a group view and triggers the `ErrorBoundary` fallback, when I navigate to Profile, switch to another group, or switch users, then `ErrorBoundary`'s `resetKey` (`userId:activeSection:selectedGroupId`) resets immediately without requiring a full page reload.

---

### User Story S-5 (serves J-5, Implemented)
As an **Accepted Group Member**, I want to store receive-only payout methods, copy an accepted group peer's payout details in one tap inside Settle Up, and complete two-sided manual settlements with idempotent retry safety, so that repayments are accurate and mutually confirmed.

**Acceptance Criteria:**
- **Normal flow (payout details & 1-tap copy):** Given I am in Profile → Payout Methods, when I add a Bank/IBAN or wallet receiving method (with the persistent receive-only safety warning against entering card numbers/CVVs/PINs) and mark it Preferred, then any accepted peer in a shared group sees it first inside the Settle Up sheet and can copy the account identifier in one tap with `"Copied"` feedback.
- **Normal flow (two-sided settlement confirmation & pre-settle refresh):** Given I owe Maya `€38.33`, when I open Settle Up, then the app first refreshes live group balances and pending settlements; when I record `€38.33` (`BANK_TRANSFER` or `CASH`, full or partial), the settlement enters `PENDING_CONFIRMATION` without changing confirmed balances yet. If I try to confirm my own settlement, the server blocks self-confirmation (`403`). Only Maya (the counterparty) can tap **Confirm** (updating confirmed balances) or **Reject** (with an optional note), while I may **Cancel** while pending.
- **Boundary value (partial, over-settlement & single-entry maximum):** Given I owe `$50.00`, when I record and Maya confirms `$20.00`, then my remaining debt drops cleanly to `$30.00`; if I record `$60.00` (beyond the suggested debt), the UI warns me while still allowing confirmation, flipping the net balance to Maya owing me `$10.00`. If I enter a settlement amount exceeding `MAX_AMOUNT_MINOR` (`1,000,000,000,000` minor units — e.g., `$10,000,000,000.01` USD), then both inline Settle Up validation and `POST /settlements` reject it with `400 AMOUNT_TOO_LARGE` and `"Amount is too large. The maximum for a single entry is <formatted max>."`.
- **Carrying on after an error (`409 IDEMPOTENCY_KEY_MISMATCH` retry):** Given a settlement submission already succeeded under a client `idempotencyKey` (or timed out after succeeding) and I change the amount or payment method and retry with the same key, when the API detects the payload mismatch and returns `409 IDEMPOTENCY_KEY_MISMATCH`, then the client automatically refreshes pending settlements and rotates to a fresh idempotency key so I can safely inspect the existing settlement or submit a genuinely new one without accidental duplication.

---

### User Story S-6 (serves J-6, Implemented)
As an **Accepted Group Member**, I want to sign up and sign in with an email and bcrypt-hashed password after mandatory email verification, recover a forgotten password securely, and stay protected against brute-force or account-enumeration attacks, so that I can access my ledgers from any browser, phone, or incognito window safely.

**Acceptance Criteria:**
- **Invalid input (short password):** Given I am registering or resetting my password, when I enter a password shorter than 8 characters, then the request is rejected with a `400` validation error and no account or hash is updated.
- **Mandatory email verification gate:** Given I just registered a new account (`status = INVITED`, `email_verified_at = null`), when I try to sign in with my email and password before clicking the 24-hour verification link, then login is blocked with `403 EMAIL_NOT_VERIFIED`, zero session cookies are issued, and I cannot read any groups. Once I verify via the single-use SHA-256-hashed link (even in a different browser/device), my status becomes `ACTIVE` and email + password sign-in works anywhere.
- **Zero-enumeration Forgot Password & session revocation:** Given I submit either an existing or non-existent email on Forgot Password, when the request completes, then the UI always displays `"Check your inbox — we've sent a password reset link..."` and applies identical rate limits to both cases. When I complete reset via the 15-minute single-use token, my bcrypt password hash updates and **all** active `HttpOnly` sessions for my account are immediately revoked.
- **Multi-dimensional login rate limiting:** Given repeated failed sign-in attempts occur, when limits are exceeded across `(email, ip, device)`, `(email, ip)`, `(email, device)`, per-device, per-IP, or the higher global per-email ceiling, then the API returns `429 Too Many Requests`—blocking IP-rotation brute force from the same device while preventing a single attacker from easily DoS-locking a legitimate user signing in from another device and network.
- **Session persistence & revocation:** Given I am signed in with an authenticated `HttpOnly` session cookie, when I reload the browser or a serverless container cold-starts, then my HMAC-SHA256 signed session persists seamlessly without logging me out; any tampered or expired token is rejected with `401 SESSION_EXPIRED`, and explicit sign-out or password reset immediately invalidates the session.

---

### User Story S-7 (serves J-7, Implemented)
As a **Pending Group Invitee**, I want to review incoming group invitations and accept or decline them before sharing my payout details or being included in expenses, so that unsolicited group invites can never leak my bank details or trap me in shared debts.

**Acceptance Criteria:**
- **Normal flow (consent-based pending invitation):** Given I already have an `ACTIVE` account with saved payout methods and another user adds my email to a new or existing group, when the invite is sent, then my membership is created with `invite_status = PENDING` (not enrolled immediately) and appears in my Group Invitations panel showing the group name and inviter.
- **Strict privacy & ledger protection while pending:** Given my group invitation is `PENDING`, when any member of that group requests my payout details, then the API returns `403 Forbidden` with zero payout data; when any member attempts to include me as a payer or split participant in a new expense or as a counterparty in a settlement, then the API blocks the write with `400 MEMBER_INVITE_PENDING`.
- **Carrying on (clean 1-tap decline or accept):** Given my invitation is `PENDING`, when I tap **Decline**, then my invitation transitions cleanly to `DECLINED` with zero residual debt or payout exposure (`403 Forbidden` remains enforced). When I instead tap **Accept**, my membership becomes `ACCEPTED`, I gain full group access, and mutually accepted group peers can now view my payout details (`FR-PAY-04`).

---

### User Story S-8 (serves J-8, Implemented)
As an **Invited Non-User (Unregistered Friend)**, I want my pre-existing email-bound groups, expenses, balances, and pending settlements to transfer to me automatically once I verify ownership of my email address, so that I pick up right where my friends started with zero manual claiming.

**Acceptance Criteria:**
- **Normal flow (accept invite link or independent signup + verification):** Given Maya invited `sam@example.com` to Group A and Omar invited `sam@example.com` to Group B (creating one canonical `INVITED` user record without revealing either group to the other), when Sam either opens a 7-day **Accept Invite & Set Password** link and sets a password OR registers independently with `sam@example.com` + password and clicks the 24-hour verification link, then Sam's account transitions `INVITED → ACTIVE`, prompts for first-time Display Name confirmation, and immediately displays both Group A and Group B with all expenses, balances, and pending settlements intact.
- **Security boundary (unverified signup hijack blocked):** Given `sam@example.com` has been invited to Group A, when someone else registers with `sam@example.com` + a password but never verifies email ownership, then they are blocked with `403 EMAIL_NOT_VERIFIED` and see zero groups, expenses, or balances.
- **Zero manual claiming:** Given any authenticated user navigates the app or calls the API, when they look for placeholder claiming or account merging controls, then no UI or API exists to manually claim or merge another email's account.

---

### User Story S-9 (serves J-9, Implemented)
As a **Group Organizer**, I want to archive completed groups as read-only and prevent members from leaving or being removed while unsettled balances or pending settlements exist, so that historical records stay intact and no one disappears mid-debt.

**Acceptance Criteria:**
- **Normal flow (archiving & read-only enforcement):** Given a group is active, when I tap **Archive Group**, then if any unsettled balances or pending settlements exist a clear warning banner is shown first; once archived, the group moves under Archived Groups, remains readable for audit history, and blocks new expenses, edits, and settlements until unarchived.
- **Boundary / guardrail (blocking departure with non-zero balance or pending settlement):** Given a member has a non-zero confirmed balance in any currency OR at least one `PENDING_CONFIRMATION` settlement in the group, when they try to leave or I try to remove them, then the server blocks the request and explains the exact unsettled currencies or pending settlements. Once all currencies reach `0` and zero pending settlements remain, departure/removal succeeds while historical expenses retain their display name for audit integrity.

---

## Not Implemented Stories (Explicit MVP Non-Goals & Future Roadmap)

### User Story S-10 (serves J-10, Not implemented)
As an **Accepted Group Member**, I want to convert multi-currency group balances into a single settlement currency using an agreed or live FX exchange rate, so that I can pay back a multi-country trip in one transfer.

**Acceptance Criteria (Planned — Not implemented in MVP):**
- Given a group has non-zero `USD` and `EUR` balances, when I select a target settlement currency and confirm an FX rate, then the system calculates a transparent converted equivalent without overwriting the original expense currencies. *(Currently out of scope per PRD §2.2; currencies remain strictly isolated.)*

---

### User Story S-11 (serves J-11, Not implemented)
As a **Group Organizer**, I want to upload a photo of a restaurant or grocery receipt and automatically extract line items, tax, and tip to assign per diner, so that I can split itemized bills without manual arithmetic.

**Acceptance Criteria (Planned — Not implemented in MVP):**
- Given I upload a receipt image in the expense form, when OCR processing finishes, then individual items appear for per-member assignment with proportional tax and tip distribution. *(Currently out of scope per PRD §2.2.)*

---

### User Story S-12 (serves J-12, Not implemented)
As an **Accepted Group Member**, I want live WebSocket updates whenever another group member adds an expense or confirms a settlement, so that my group view updates instantaneously without manual refresh.

**Acceptance Criteria (Planned — Not implemented in MVP):**
- Given two members have the same group open simultaneously, when Member A logs an expense, then Member B's view updates within 2 seconds without clicking Refresh. *(MVP intentionally uses explicit Refresh, tab-focus re-fetch, and mandatory pre-settle refresh with `409` optimistic locking instead of WebSockets.)*

---

### User Story S-13 (serves J-12, Not implemented)
As an **Accepted Group Member**, I want verification links, group invites, password resets, and settlement alerts delivered via a production transactional SMTP/email service, so that real email addresses receive messages in their actual inbox.

**Acceptance Criteria (Planned — Not implemented in MVP):**
- Given a production email provider (e.g., Resend or Postmark) is configured, when I register, invite a friend, request a password reset, or record a settlement, then a real transactional email is delivered to the recipient's inbox within 5 seconds. *(In local development, SplitWiser captures every auth and notification email inside the built-in **Dev Mail Inbox** so reviewers can test all flows with zero external keys; on the live Vercel demo, `/api/dev/*` is disabled and seeded demo accounts are provided.)*

---

### User Story S-14 (serves J-12, Not implemented)
As a **Group Organizer**, I want group data persisted in a managed cloud PostgreSQL database rather than local or ephemeral SQLite storage, so that hosted serverless deployments retain data permanently across cold starts.

**Acceptance Criteria (Planned — Not implemented in MVP):**
- Given `DB_DRIVER=postgres` and `DATABASE_URL` are configured, when the NestJS API boots, then a PostgreSQL adapter implementing `IDatabaseProvider` and all 9 repository interfaces runs migrations and persists all writes durably. *(The hexagonal `IDatabaseProvider` and 9 repository ports are already implemented and tested in `apps/api/src/database/`, with SQLite implemented for local MVP and ephemeral `/tmp/splitwiser.db` used on the Vercel demo; the PostgreSQL adapter itself is not yet implemented.)*

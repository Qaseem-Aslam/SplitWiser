# SplitWiser — Product Requirements Document (PRD)

| Metadata | Details |
| :--- | :--- |
| **Product Name** | SplitWiser |
| **Document Version** | 1.0 (MVP Specification) |
| **Status** | Ready for Design & Engineering Review |
| **Platform** | Mobile-First Web App / Progressive Web App (PWA) |
| **Monetization Model** | 100% Free Utility (No paywalls, no expense caps, no ads) |

---

## 1. Executive Summary & Product Vision

### 1.1 Problem Statement
Friends, travelers, diners, and housemates rely on neutral expense-splitting ledgers to track shared costs across cash and disparate banking ecosystems. However, the dominant incumbent (**Splitwise**) has degraded its core utility with strict free-tier daily expense limits (3–5 expenses/day), intrusive ad countdowns, and a dated, cluttered, form-heavy mobile UI. Meanwhile, bank-native splitters (Venmo Groups, Revolut, Monzo) lock groups into single banking ecosystems and break down for cash-first or international friend groups, and anonymous web splitters lack accountability, edit histories, and safe payout coordination.

### 1.2 Product Vision
**SplitWiser** is a fast, clean, **100% free**, mobile-first PWA for persistent friend groups to log unlimited shared expenses in multiple currencies, audit every change transparently, find friends' payment receiving details in one tap, and confirm manual settlements with mutual trust.

### 1.3 Core Differentiators vs. Splitwise
1. **Zero Artificial Friction:** Unlimited expenses, groups, and currencies—forever free, zero ads.
2. **Modern 3-Tap Mobile UX:** Progressive disclosure replaces cluttered multi-field forms; the 80% case (equal split paid by you) completes in seconds.
3. **Built-In Payout Details Directory:** Friends store receive-only payout details once (Bank/IBAN, Venmo, GCash, Easypaisa, local wallets); anyone owing them copies the account details right inside the Settle Up flow.
4. **Radical Trust & Transparency:** Full field-level **Transaction Edit History** directly on every expense screen, paired with **Two-Sided Settlement Confirmation** so nobody can unilaterally wipe a debt.
5. **Email-Bound Security Without Friction:** Add unregistered friends by email immediately; they sign in anywhere (any browser, mobile PWA, or incognito window) with **Email + Password** after mandatory email verification and auto-inherit their ledgers—zero open/manual placeholder claiming and zero cross-browser Magic Link friction.

---

## 2. Goals, Non-Goals & MVP Scope Boundaries

### 2.1 MVP Goals
* Deliver a **sub-10-second** expense-logging experience on mobile browsers with an installable PWA shell.
* Ensure **100% accounting integrity** (zero-sum minor-unit integer ledger, deterministic rounding, immutable revision log, isolated per-currency balances).
* Eliminate settlement ambiguity via **Payout Details + Two-Sided Confirmation**.
* Keep engineering complexity lean by avoiding live real-time sync infrastructure while preventing silent overwrites via optimistic concurrency control.

### 2.2 Explicit Scope Boundaries

| In Scope (MVP — V1) | Explicitly Out of Scope (Non-Goals for MVP) |
| :--- | :--- |
| Mobile-first Web App / installable PWA | Native iOS / Android apps |
| Email + Password authentication (bcrypt-hashed) with mandatory Email Verification & Forgot/Reset Password | Google / Apple / Social OAuth, Magic Link-only login, SMS OTP |
| Persistent Groups (Groups-only model) | Standalone non-group 1-on-1 "Friends" tabs |
| Curated multi-currency support (isolated per-currency balances) | Automatic FX conversion or cross-currency debt netting |
| Unlimited expenses: Equal, Exact, Percentage, Shares + Multi-Payer | Receipt OCR scanning, line-item tax/tip splitting, recurring expenses |
| Full multiplayer Add / Edit / Soft-Delete + per-transaction Edit History | Live / near real-time sync (WebSockets, SSE, live presence, CRDTs) |
| Splitwise-style Debt Simplification (per currency, computed view) | In-app payment processing, bank feeds, or money transmission |
| Payout Details Profile (receive-only, group-member-only visibility) | Public payout profiles or storing sensitive card/CVV/PIN data |
| Two-sided manual Settlement Confirmation (Cash / Bank Transfer, full & partial) | Offline write queue / conflict-free offline editing |
| Optimistic concurrency checks + refresh-on-focus / pre-settle refresh | Charts, spending analytics, CSV/PDF exports, push notifications |

---

## 3. Core User Personas & End-to-End User Journeys

### 3.1 Personas
* **The Group Organizer ("Maya"):** Plans dinners, weekend trips, and household runs. Wants to spin up a group immediately—even before friends sign up—log expenses rapidly, and never chase people for bank account numbers.
* **The Casual Group Member ("Bilal"):** Gets invited via email to a trip or dinner group. Refuses bloated signups or subscriptions. Wants to verify what he owes, check who edited a bill, copy Maya's bank/wallet details, transfer the money, and get confirmation that they're even.

### 3.2 End-to-End User Journeys

#### Journey 1: Creating a Group & Adding Unregistered Friends
1. Maya signs in with her verified **Email + Password** (`maya@example.com`) from any browser, mobile PWA, or incognito window.
2. She taps **+ New Group**, enters `"Lisbon Trip"`, picks a default currency (`EUR`), and adds Bilal (`bilal@example.com`, optional display name `"Bilal"`) and Sara (`sara@example.com`).
3. SplitWiser creates `INVITED` email-bound user records (`password_hash = null`, `email_verified_at = null`) for any unregistered emails and emails each a 7-day invite link (**Accept Invite & Set Password**).
4. Maya immediately logs `"Airport Taxi — €45.00"` split equally among Maya, Bilal, and Sara—zero waiting for them to join.

#### Journey 2: Invited Friend Auto-Inherits Ledgers
1. Bilal opens the invite email on his phone, taps **Accept Invite & Set Password**, and creates a password (or independently registers on SplitWiser with `bilal@example.com` + password and clicks the mandatory verification link sent to his inbox—even if that link opens in a different browser or device).
2. Upon completing email verification, Bilal's account transitions `INVITED → ACTIVE`. He can now sign in with Email + Password in any browser, phone, or incognito window, and confirms/sets his display name.
3. Bilal lands directly in **Lisbon Trip**, automatically seeing all groups, expenses, and balances tied strictly to `bilal@example.com`. He adds his **Payout Details** (e.g., Revolut / local bank) in his profile.

#### Journey 3: Multiplayer Logging, Editing & Auditing an Expense
1. Sara logs `"Dinner at Time Out"` paid jointly by Sara (`€60`) and Bilal (`€40`), split by **Exact Amounts** across the 3 friends.
2. Later, Bilal notices he actually contributed `€45` (`€105` total). He taps the expense → **Edit**, updates his payer share and total, and saves.
3. SplitWiser checks the expense's `version`, saves Revision #2, and recalculates group balances.
4. Maya opens `"Dinner at Time Out"` → scrolls to **Edit History**, and clearly sees: *Created by Sara (€100) → Edited by Bilal (Total €100 → €105; Bilal paid €40 → €45) at 9:42 PM*.

#### Journey 4: Viewing Payout Details & Two-Sided Settlement
1. After the trip, Bilal opens **Balances** in Lisbon Trip. Simplified Debt shows: *"You owe Maya €38.33"*.
2. Bilal taps **Settle Up** (SplitWiser refreshes latest balances first).
3. Inside the Settle sheet, Bilal sees Maya's preferred **Payout Details** (e.g., IBAN + Account Holder Name) with a **1-Tap Copy** button and a quick copy for `38.33`.
4. Bilal sends €38.33 via his banking app, returns to SplitWiser, selects **Bank Transfer**, confirms amount `€38.33` (full or partial), and taps **Record Settlement**.
5. The settlement enters `PENDING_CONFIRMATION`. Maya receives an email notification and sees an actionable banner in the group: *"Bilal recorded €38.33 (Bank Transfer) — Confirm / Reject"*.
6. Maya checks her bank app and taps **Confirm**. The settlement transitions to `CONFIRMED`, and Bilal's EUR balance with Maya drops to `€0.00`.

---

## 4. Functional Requirements

### 4.1 Authentication, Email Verification & Email-Bound Auto-Inheritance (`FR-AUTH`)

> **Product Rationale:** SplitWiser uses **Email + Password authentication (bcrypt-hashed)** with **mandatory email verification** instead of passwordless Magic Link-only login. This eliminates cross-browser, mobile PWA, and incognito login friction caused by email links opening in a different browser context, while strictly preserving SplitWiser's email-bound `INVITED → ACTIVE` auto-inheritance model. No Google/Apple/social OAuth and no SMS OTP are included in MVP.

| ID | Requirement | Acceptance Criteria |
| :--- | :--- | :--- |
| **FR-AUTH-01** | **Email + Password Registration & Mandatory Email Verification Gate** | Users sign up with email + password (minimum 8 characters, stored exclusively using **bcrypt** password hashing—never plaintext) and an optional display name. Newly registered accounts remain unverified (`email_verified_at = null`, `status = INVITED`) and **CANNOT sign in or view any groups** until they click a single-use, time-limited verification link sent to their email (**24-hour expiry**). Once verified (even if the link is opened in a different browser or device), the account transitions to `ACTIVE` and can sign in with email + password in any browser, phone, or incognito window. No Google/Apple/social OAuth and no SMS OTP exist in MVP. |
| **FR-AUTH-02** | **Canonical Email Normalization** | All email addresses MUST be trimmed of leading/trailing whitespace and lowercased prior to storage, uniqueness checks, invite creation, and authentication matching (`Alex@Site.COM` ≡ `alex@site.com`). |
| **FR-AUTH-03** | **Email-Bound Pending (`INVITED`) Users** | Any group member may add a participant to a group by entering an email address (plus an optional display name). If no account exists for that canonical email, the system creates an `INVITED` user record (`password_hash = null`, `email_verified_at = null`) bound strictly to that email and dispatches a **7-day invite link** (**Accept Invite & Set Password**). If an `INVITED` or `ACTIVE` record already exists for that email, the system links the existing record to the group without exposing membership in other groups. |
| **FR-AUTH-04** | **Automatic Inheritance & Zero Manual Claiming** | Both accepting an invite link (setting a password via the single-use invite token) **and** registering independently with email + password followed by verifying email ownership transition the email-bound account from `INVITED` to `ACTIVE` and automatically inherit **all** groups, expenses, edit references, and balances bound strictly to that verified email—and *no other* accounts. An unverified signup using an invited friend's email MUST NOT grant access to any groups, expenses, or balances until email ownership is verified. There MUST be **no UI or API** allowing any user to manually claim, merge, or take over another placeholder account. |
| **FR-AUTH-05** | **First-Time Profile Onboarding** | On first verified login (`INVITED → ACTIVE` via invite acceptance or net-new signup + verification), prompt the user to confirm/set their **Display Name** (pre-filled if provided by an inviter or at registration, editable by the user). Optionally offer a skippable prompt to add Payout Details. |
| **FR-AUTH-06** | **Forgot/Reset Password, Session Revocation & Link Expiry/Resend** | Users can request a password reset email from the Sign In screen (**zero account enumeration**—always displaying a direct *"Check your inbox — we've sent a password reset link..."* confirmation even when the email does not exist, and applying identical rate limits to existing and non-existent emails). Login attempts are protected by multi-dimensional rate limiting associated with **email, device, and IP** (`(email, ip, device)`, `(email, ip)`, `(email, device)`, per-device, per-IP, and a higher global per-email ceiling so a single attacker cannot DoS-lock a legitimate user on another device or network). Reset tokens are single-use, **SHA-256 hashed at rest**, expire in **15 minutes**, update the user's bcrypt password hash, and **immediately revoke all active sessions** for that user. Email verification links expire in **24 hours** and invite links expire in **7 days**; expired links prompt a rate-limited resend, and group members can resend an invite to an `INVITED` member (rate-limited). |
| **FR-AUTH-07** | **Typo Recovery Guardrail** | To prevent cross-group hijacking, a member CANNOT edit the email address of an `INVITED` user in place. To fix a mistyped email (e.g., `bobb@` instead of `bob@`), a member adds the correct email, edits any affected expenses to reassign shares to the correct email, and then removes the mistyped `INVITED` user (allowed once their balances and expense references are zeroed/reassigned). |

---

### 4.2 Groups & Membership Management (`FR-GRP`)

| ID | Requirement | Acceptance Criteria |
| :--- | :--- | :--- |
| **FR-GRP-01** | **Groups-Only Architecture** | Every expense, balance, and settlement MUST belong to exactly one Group. There is no standalone non-group 1-on-1 expense ledger (2 friends splitting costs simply create a 2-person group). Existing `ACTIVE` users can only participate in a group's expenses or settlements after accepting their group invitation (`invite_status = ACCEPTED`); pending invitees are blocked (`400 MEMBER_INVITE_PENDING`). |
| **FR-GRP-02** | **Group Creation, Settings & Consent-Based Invitations** | Any `ACTIVE` user can create a group with: **Name** (required, 1–80 chars), **Default Currency** (from curated ISO list; UX default only), and **Simplify Debts** toggle (default: `ON`). Any accepted active group member can edit the group name, default currency, or Simplify Debts toggle (changes logged in Group Activity).<br>• **Existing `ACTIVE` Users (Consent Required):** Adding an existing `ACTIVE` user to a group (at group creation or via Add Member) sends a **Pending Group Invitation** (`invite_status = PENDING`) rather than immediately enrolling them. The invited user can **Accept** or **Decline** the invitation from their Group Invitations panel.<br>• **Pending Invitation Protections:** While an existing user's invitation is `PENDING`: (1) their payout details remain strictly hidden (`403 Forbidden`); (2) they cannot be added to new expenses or settlements (`400 MEMBER_INVITE_PENDING`), guaranteeing they can always decline cleanly with one tap without being trapped by unsolicited expenses; and (3) existing accepted members can cancel the pending invitation at any time.<br>• **Unregistered Friends (`users.status = INVITED`):** Unregistered email addresses retain pre-signup ledger support (`FR-AUTH-03` / `FR-AUTH-04`) since they have no registered account or payout details yet. |
| **FR-GRP-03** | **Member Listing & Status Indicators** | Group member list displays Display Name, email (visible to group peers), and status badge (`Active`, `Pending Invitation` for existing users awaiting consent with a **Cancel Invite** action, or `Invited / Pending Signup` for unregistered emails with a **Resend Invite** action). |
| **FR-GRP-04** | **Leaving / Removing Members Guardrail** | A member MAY leave or be removed from a group **only if**: (a) their confirmed net balance is `0` across **all** currencies in that group, AND (b) they have **zero** `PENDING_CONFIRMATION` settlements in that group. If non-zero, block removal and show a clear message detailing unsettled currencies/pending settlements. Historical expenses referencing a departed member retain their display name for audit integrity. |
| **FR-GRP-05** | **Group Archiving** | Any active member can **Archive** a group. If unsettled balances or pending settlements exist, display a clear warning and badge (*"Has unsettled balances"*) so abandoned groups don't clutter the home screen. Archived groups are read-only until unarchived. |

---

### 4.3 Expense Management (`FR-EXP`)

| ID | Requirement | Acceptance Criteria |
| :--- | :--- | :--- |
| **FR-EXP-01** | **Fast 3-Tap Default Flow** | Opening `+ Add Expense` inside a group pre-fills: `Paid by = Current User (100%)`, `Split = Equally among all current group members`, `Currency = Group's Default Currency (or last used currency in group)`, `Date = Today`. Submitting requires only entering **Amount** and **Description**. |
| **FR-EXP-02** | **Expense Core Fields** | Every expense stores: `title` (required, 1–120 chars), `total_amount` (positive integer in minor units, `> 0`), `currency_code` (from curated ISO 4217 list), `expense_date` (date, defaults to today), `notes` (optional, up to 500 chars), `payers[]`, `splits[]`, `split_mode`, `version` (integer starting at `1`), and `is_deleted` (boolean). |
| **FR-EXP-03** | **Curated Multi-Currency Support** | Users may select any currency from the curated ISO 4217 list per expense, regardless of the group's default currency. Each currency obeys its official minor-unit exponent (e.g., 2 decimals for USD/EUR/PKR/PHP/INR; 0 decimals for JPY/KRW; 3 decimals for KWD/BHD). No automatic FX conversion is performed. |
| **FR-EXP-04** | **Multi-Payer Support** | An expense may have **1 or more payers** from the group. Each payer specifies an integer minor-unit amount paid (`> 0`). Validation MUST enforce `sum(payer.amount_paid) === total_amount` before saving. |
| **FR-EXP-05** | **All Four Split Modes** | Every expense supports switching between 4 split modes over any non-empty subset of group members (a payer may have `0` owed share if they paid solely for others):<br>1. **Equal:** Divided equally across selected participants.<br>2. **Exact Amounts:** Explicit minor-unit amount entered per participant; `sum(owed) === total_amount`.<br>3. **Percentages:** Percentage per participant (up to 2 decimal places, e.g., `33.33%`); `sum(percentages) === 100.00%`.<br>4. **Shares / Weights:** Positive numeric weights per participant (e.g., `1`, `2`, `0.5`, `1.5`, up to 2 decimals; at least one `> 0`). |
| **FR-EXP-06** | **Exact Integer Math & Fair Deterministic Rounding** | All monetary calculations MUST use integer minor units (never IEEE-754 floating-point). For **Equal**, **Percentage**, and **Shares** splits where exact division leaves a remainder `R` (`0 <= R < N` minor units):<br>• Assign `floor(exact_share)` to each participant.<br>• Distribute `+1` minor unit to the top `R` participants using the **Largest Remainder Method** (descending fractional remainder).<br>• Break ties deterministically using a stable hash of `(expense_id, member_id)` so the extra minor unit is distributed fairly over time and never flickers across renders.<br>• **Persist the final computed minor-unit `amount_owed` per participant** on the expense revision so historical values are immutable. |
| **FR-EXP-07** | **Full Multiplayer Editing** | Any `ACTIVE` member of the group may edit any non-deleted expense's title, amount, currency, date, notes, payers, or splits. Edits MUST increment `version` and record an immutable revision (see `FR-HIST`). |
| **FR-EXP-08** | **Soft-Delete & Restore** | Any `ACTIVE` group member may soft-delete an expense. Soft-deleted expenses are immediately excluded from balance and simplified-debt calculations, marked `Deleted` in the Activity Log, and may be **Restored** by any active group member (both delete and restore append entries to the expense's Edit History). |

---

### 4.4 Full Transaction Edit History & Group Activity (`FR-HIST`)

| ID | Requirement | Acceptance Criteria |
| :--- | :--- | :--- |
| **FR-HIST-01** | **Immutable Append-Only Revision Log** | Every expense creation (`CREATED`), edit (`UPDATED`), soft-delete (`DELETED`), and restore (`RESTORED`) MUST persist an immutable revision record storing: `revision_number`, `event_type`, `actor_user_id`, `timestamp` (UTC), full post-change snapshot, and structured field-level diffs from the prior revision. |
| **FR-HIST-02** | **Visible Directly on Transaction Details** | Opening any expense's **Transaction Details** screen MUST prominently display an **Edit History** section showing:<br>• Who initially created the expense and when.<br>• Every subsequent edit in chronological (or reverse-chronological) order: **who edited it**, **when**, and **exact before → after diffs** for every changed field (Title, Total Amount/Currency, Date, Notes, Payers, Split Mode, and individual member shares). |
| **FR-HIST-03** | **Edited Indicator on Feed** | Expenses with `version > 1` display a subtle `"Edited"` indicator on the Group Expense Feed so members know at a glance a transaction was modified after creation. |
| **FR-HIST-04** | **Group Activity Feed** | Each group includes an **Activity** view listing chronological group events: expense created/edited/deleted/restored, settlements requested/confirmed/rejected/cancelled, member joined/invited/removed, and group settings changed. Tapping an expense activity row navigates directly to that expense's Transaction Details (and its Edit History). |

---

### 4.5 Balances & Simplified Debt Engine (`FR-BAL`)

| ID | Requirement | Acceptance Criteria |
| :--- | :--- | :--- |
| **FR-BAL-01** | **Per-Currency Net Balance Formula** | Within each `(group_id, currency_code)`, each member `u`'s **Confirmed Net Balance** is:<br>`net[u] = sum(expense_paid[u]) - sum(expense_owed[u]) + sum(confirmed_settlements_paid_by[u]) - sum(confirmed_settlements_received_by[u])`<br>Only non-deleted expenses and `CONFIRMED` settlements are included. Invariant: `sum(net[u]) === 0` across all group members for every currency. |
| **FR-BAL-02** | **Isolated Multi-Currency Display** | The group Balances card lists each currency with non-zero balances independently (e.g., *"You owe $45.00 USD"* and *"You are owed €12.50 EUR"*). Currencies whose member balances are all `0` (and have no pending settlements) are collapsed/hidden from the active summary. |
| **FR-BAL-03** | **Splitwise-Style Debt Simplification (Computed View)** | When `simplify_debts = ON` for a group, the system computes a simplified set of suggested payments/transfers **independently per currency** as a pure read/view projection over `net[]` (never mutating underlying expenses or settlements):<br>• Every transfer is from a debtor (`net < 0`) to a creditor (`net > 0`).<br>• Sum of outgoing transfers for each debtor `=== abs(net[debtor])`.<br>• Sum of incoming transfers for each creditor `=== net[creditor]`.<br>• Total number of transfers `<= M - 1` (where `M` is the count of non-zero members) with zero cycles.<br>• Toggling `simplify_debts` ON/OFF never alters historical data or confirmed settlements.<br>• **Known Limitation (Large Groups):** Exact subset-partitioning computes the global minimum number of transfers for groups with `<= 12` non-zero members in a currency. Because global min-cash-flow partitioning is NP-hard, larger groups (`> 12` non-zero members in a currency) fall back to a deterministic greedy matcher (`<= M - 1` transfers), which may occasionally produce a few extra transfers compared to the theoretical global minimum while keeping all net balances 100% exact. |
| **FR-BAL-04** | **Pairwise Mode (`simplify_debts = OFF`)** | When `simplify_debts = OFF`, balances display direct pairwise obligations per currency (computed per expense without cross-expense debt simplification—for single-payer expenses, each participant's owed share creates a direct edge to the payer; for multi-payer expenses, each participant's single-expense net delta `paid - owed` is matched deterministically from single-expense net debtors to single-expense net creditors so exact minor-unit net parity is preserved and debtors avoid unnecessary split micro-transfers, e.g., if A pays $60 and B pays $40 on a $100 5-way equal split, C and D each owe A $20 and E owes B $20—offset by confirmed direct pairwise settlements between those two members). |
| **FR-BAL-05** | **Explainable Simplification ("Why?")** | Each simplified debt row (e.g., *"Bilal pays Sara €25.00"*) includes a lightweight expandable **"How is this calculated?"** breakdown displaying each member's overall net balance in that currency so users immediately understand why they are paying a specific person. |

---

### 4.6 Payout Details Directory (`FR-PAY`)

| ID | Requirement | Acceptance Criteria |
| :--- | :--- | :--- |
| **FR-PAY-01** | **User Payout Profile (Multi-Method)** | Every `ACTIVE` user can add, edit, reorder/star (**Preferred**), and delete multiple payout receiving methods in their Profile. Supported method presets include: **Bank Account / IBAN**, **Venmo**, **GCash**, **Easypaisa**, **PayPal**, **Wise**, **UPI**, **Zelle**, and **Other / Local Wallet**. |
| **FR-PAY-02** | **Structured Receive-Only Fields** | Each payout method stores: `method_type` (required), `account_holder_name` (required), `account_identifier` (required — e.g., Account #, IBAN, mobile #, `@handle`), `institution_name` (optional — e.g., Bank Name), `label` (optional nickname), `notes` (optional — e.g., branch/SWIFT), and `is_preferred` (boolean). |
| **FR-PAY-03** | **Receive-Only Safety Guardrail** | The Add/Edit Payout Method screen MUST display a persistent helper notice: *"Add receive-only payment details so friends know where to send money. Never enter credit/debit card numbers, CVVs, PINs, or passwords."* |
| **FR-PAY-04** | **Strict Group-Peer Privacy Boundary** | User A's payout details MUST be accessible **only** to authenticated `ACTIVE` users who share at least one non-deleted group with User A where **both** users have accepted membership (`invite_status = ACCEPTED`, `left_at = null`). Unauthenticated requests, users with no shared group, and users whose shared group membership is `PENDING` or `DECLINED` MUST NEVER gain access and MUST receive `403 Forbidden` / zero payout data. |
| **FR-PAY-05** | **1-Tap Copy Inside Settle Flow & Member Card** | Inside the **Settle Up** sheet (when viewing who to pay) and on a group member's profile modal, display their payout methods (Preferred first) with a **1-Tap Copy** button on the `account_identifier` (with immediate `"Copied"` feedback). If the recipient has not added any payout details, display a clean empty state (*"[Name] hasn't added payout details yet — you can still settle in Cash or ask them directly"*). |

---

### 4.7 Two-Sided Settlement Flow (`FR-SET`)

#### Settlement State Machine
```mermaid
stateDiagram-v2
    [*] --> PENDING_CONFIRMATION: Initiated by Payer or Payee
    PENDING_CONFIRMATION --> CONFIRMED: Counterparty taps Confirm
    PENDING_CONFIRMATION --> REJECTED: Counterparty taps Reject with optional note
    PENDING_CONFIRMATION --> CANCELLED: Initiator taps Cancel
    CONFIRMED --> [*]
    REJECTED --> [*]
    CANCELLED --> [*]
```

| ID | Requirement | Acceptance Criteria |
| :--- | :--- | :--- |
| **FR-SET-01** | **Initiating a Settlement (Full or Partial)** | Either the **Payer** (*"I paid [Name]"*) or the **Payee** (*"I received from [Name]"*) can initiate a settlement inside a group specifying: `from_user_id` (payer), `to_user_id` (payee, `!= from_user_id`), `amount` (integer minor units `> 0`, pre-filled with suggested balance but editable for partial settlements), `currency_code`, `payment_method` (`CASH` or `BANK_TRANSFER`, optional reference to which payout method label was used), and optional `note` (e.g., transaction reference #). |
| **FR-SET-02** | **Strict Two-Sided Confirmation** | Every newly created settlement starts in `PENDING_CONFIRMATION` and requires the **counterparty** (the user who did *not* initiate it) to tap **Confirm** or **Reject**. The initiator CANNOT confirm their own settlement, but MAY **Cancel** it while `PENDING_CONFIRMATION`. |
| **FR-SET-03** | **Pending vs. Confirmed Balance Treatment** | • `PENDING_CONFIRMATION` settlements do **NOT** modify Confirmed Balances or Simplified Debts until `CONFIRMED`.<br>• Active pending settlements are displayed prominently in a **"Pending Confirmations"** section at the top of the Group screen (with inline **Confirm / Reject** buttons for the counterparty, or **Cancel** for the initiator).<br>• If a user opens Settle Up for a pair/currency that already has a `PENDING_CONFIRMATION` settlement, show an explicit warning banner (*"You already have a pending $40.00 settlement with Maya"*) to prevent accidental double payment. |
| **FR-SET-04** | **Notifications on State Transitions** | Send transactional emails for key settlement transitions: (1) Settlement requested → email counterparty with direct link to Confirm/Reject; (2) Settlement confirmed/rejected → email initiator with outcome (and rejection note, if provided). |
| **FR-SET-05** | **Settling with an `INVITED` (Unregistered) User** | An `ACTIVE` user MAY record a settlement with an `INVITED` user. It enters `PENDING_CONFIRMATION` and emails the `INVITED` user an **Accept Invite & Set Password** link (*"[Name] recorded a €30.00 Cash settlement with you — verify your email and set a password to confirm or reject"*). Confirmed balances only update once the `INVITED` user verifies their email, activates their account (`INVITED → ACTIVE`), and confirms. |
| **FR-SET-06** | **Settlement Immutability** | Settlements cannot be edited in place. To fix a typo while `PENDING_CONFIRMATION`, the initiator cancels and submits a new settlement. Once `CONFIRMED`, a settlement is permanently immutable; any subsequent correction must be logged as a new offsetting settlement (requiring two-sided confirmation). |

---

### 4.8 Stale-State & Concurrency Handling (`FR-SYNC`)

| ID | Requirement | Acceptance Criteria |
| :--- | :--- | :--- |
| **FR-SYNC-01** | **Non-Real-Time Sync Architecture** | MVP explicitly does **not** require WebSockets, SSE, or live push updates. Data synchronization relies on standard request/response fetches (engineering may optionally add lightweight polling later without changing product contracts). |
| **FR-SYNC-02** | **Optimistic Concurrency Control on Edits** | Every Expense carries a monotonically increasing integer `version`. Update and soft-delete requests MUST include `expected_version`. If the server's current `version` differs, the server MUST reject the write (`409 Conflict`) and return the latest expense state. The UI displays a clear banner: *"Updated by [Editor Name] [time] ago — Reload latest changes"* and never silently overwrites the newer revision. |
| **FR-SYNC-03** | **Freshness on Focus & Manual Refresh** | The PWA MUST automatically re-fetch active group data upon route navigation and when returning to the foreground (`visibilitychange` / window focus), and provide an explicit **Refresh** button / pull-to-refresh gesture with a subtle `"Updated Xm ago"` timestamp. |
| **FR-SYNC-04** | **Mandatory Pre-Settle Refresh** | Tapping **Settle Up** MUST fetch fresh group balances and pending settlements before presenting the suggested amount. If balances changed since the user viewed the screen, display a non-blocking notice (*"Balances updated just now"*) with the refreshed figure before the user submits. |

---

## 5. Comprehensive Edge-Case & Invariant Matrix

| # | Scenario / Edge Case | Expected System Behavior & Invariant |
| :--- | :--- | :--- |
| **1** | **Rounding Pennies ($10.00 ÷ 3)** | Stored as `1000` minor units. Shares become `334`, `333`, `333` (sum strictly `1000`). The extra `1` minor unit is assigned via deterministic hash of `(expense_id, member_id)` and persisted on the revision so balances always sum to exact zero. |
| **2** | **Multi-Payer Where Payer Owes $0** | Alice pays `$60` for Bob (`$30`) and Carol (`$30`). Alice's `amount_paid = 6000`, `amount_owed = 0` (`net = +6000`). Valid and supported in all split modes. |
| **3** | **Zero or Negative Expense Amount** | Blocked by validation (`total_amount > 0`). Discounts/refunds are modeled either by editing the original expense or logging an expense paid by the recipient of the refund. |
| **4** | **Editing an Expense *After* a Settlement Was Confirmed** | Allowed (all expenses remain editable). Because balances are derived dynamically from the full ledger (`Expenses + Confirmed Settlements`), editing an old dinner from `$60 → $90` immediately surfaces the `$30` delta as a new net balance and logs the exact diff in the expense's Edit History. Confirmed settlements remain untouched. |
| **5** | **Concurrent Edit by Two Members (No WebSockets)** | Alice & Bob both load Expense `v2`. Alice saves first → `v3`. Bob submits with `expected_version = 2` → server returns `409 Conflict`. Bob sees *"Updated by Alice just now"* and must reload `v3` before re-applying changes. Zero silent data loss. |
| **6** | **Partial Settlement + Over-Settlement** | Bob owes Alice `$50`. Bob logs `$20 Cash` (Confirmed) → remaining debt `$30`. If Bob logs `$60` (Confirmed) → balance flips cleanly to Alice owing Bob `$10`. *(Warn user in UI if entered settlement amount exceeds current suggested debt, while still allowing confirmation.)* |
| **7** | **Duplicate Settlement Click / Double-Submit** | Client disables submit while in flight and sends an idempotency key. If a `PENDING_CONFIRMATION` settlement already exists for the same `(group, pair, currency)`, UI warns the user before allowing another pending settlement. |
| **8** | **Settling With an `INVITED` User** | Allowed; settlement stays `PENDING_CONFIRMATION` until the `INVITED` user verifies their email (via the invite link or independent signup + verification link), signs in, and taps **Confirm**. Does not alter confirmed balances prematurely. |
| **9** | **Email Case Sensitivity & Whitespace** | Inviting `"  Sara.K@Gmail.com "` and signing in with `"sara.k@gmail.com"` resolve to the exact same canonical account. |
| **10** | **Invited to Multiple Groups Before Signing Up (and Unverified Signup Gate)** | Maya invites `sam@x.com` to Group A; Omar invites `sam@x.com` to Group B. One `INVITED` account record exists for `sam@x.com` (`password_hash = null`, `email_verified_at = null`). Neither group reveals the other. An unverified registration using `sam@x.com` CANNOT sign in or view either group. Once Sam accepts an invite link (setting a password) or registers independently and verifies email ownership, his account transitions `INVITED → ACTIVE` and immediately sees both Group A and Group B. |
| **11** | **Typo in Invited Friend's Email** | Cannot rename email on `INVITED` user in place. Member adds the correct email, edits affected expenses to swap participant, and removes the typo `INVITED` member once their balance is `0` across all currencies. |
| **12** | **Soft-Deleting an Expense That Caused a Balance** | Balances recalculate immediately excluding the deleted expense. Soft-delete event is recorded in Expense Edit History & Group Activity; any active member can click **Restore** to reinstate it (creating a `RESTORED` revision). |
| **13** | **Toggling Simplify Debts ON/OFF Mid-Group** | Purely changes the balance presentation/suggestion layer. Zero mutations to expenses or settlements; net balance per member per currency remains strictly invariant. |
| **14** | **Multi-Currency Group Where One Currency Reaches Zero** | Group has `USD` and `EUR` expenses. Once all `EUR` debts are confirmed settled (`net = 0` for all members in `EUR`), `EUR` disappears from the active Balances card while remaining intact in Expense & Settlement history. |
| **15** | **Leaving a Group With Pending Settlement or Non-Zero Balance** | Blocked. User sees exact reason (*"Settle your €15.00 balance and resolve 1 pending settlement before leaving"*). |
| **16** | **Unauthorized Access to Payout Details** | User C (not in any mutually accepted shared group with User A—including pending or declined invitations) calls payout endpoint for User A → `403 Forbidden`. Once User C leaves the last shared group with User A, access is immediately revoked. |
| **17** | **Unsolicited Group Invite / Privacy Protection** | Adding an existing `ACTIVE` user to a group creates a pending invitation (`invite_status = PENDING`) rather than immediately enrolling them. While `PENDING`, their payout details remain `403 Forbidden` and adding them to any expense or settlement is blocked (`400 MEMBER_INVITE_PENDING`), ensuring they can always decline an unwanted group invite cleanly in one tap without being trapped by unsolicited expenses (and accepted members can cancel the pending invite at any time). |

---

## 6. UX / Design Principles & Key Screen Map

### 6.1 Mobile-First Design Principles
* **3-Tap Speed Over Density:** Optimize for thumb reach on 375px–430px mobile viewports. Primary `+ Add Expense` FAB/CTA is always thumb-accessible inside a group.
* **Progressive Disclosure:** Hide multi-payer, uneven splits, notes, and currency pickers behind crisp tappable pills inside the Add Expense sheet—zero wall-of-inputs.
* **Clarity Over Decoration:** Generous whitespace, clear semantic color coding (Green = owed to you, Coral/Red = you owe, Amber = pending confirmation, Neutral = settled), tabular numerals (`font-variant-numeric: tabular-nums`) for effortless scanning.
* **Zero-Scroll Pending Actions:** Any `PENDING_CONFIRMATION` settlement requiring the current user's action pins to the top of the Group screen until resolved.

### 6.2 Key Screen Map (MVP)

| Screen | Primary Purpose & Core Components |
| :--- | :--- |
| **1. Auth (Sign In, Register, Verify Email, Accept Invite & Forgot/Reset Password)** | • **Sign In:** Email + Password inputs, *Sign In* CTA, *Forgot password?* link, and resend-verification prompt if unverified.<br>• **Register:** Email + Password (min 8 chars) + optional Display Name → Check-inbox verification state with rate-limited resend.<br>• **Verify Email / Accept Invite:** Token landing screens (Verify Email activates account for sign-in from any browser/device; Accept Invite sets password and activates `INVITED → ACTIVE`).<br>• **Forgot / Reset Password:** Non-enumerating reset request form + 15-minute token password-reset form. |
| **2. Groups Home** | List of Active Groups (each showing group name + per-currency net summary badge + pending confirmation dot), `+ New Group` CTA, Archived Groups toggle, Profile/Payout Details icon. |
| **3. Group Detail (Hub)** | • **Top Hero Card:** Your net balance per currency + primary **Settle Up** CTA + Refresh button (`Updated Xm ago`).<br>• **Pinned Pending Settlements Banner:** Actionable `Confirm / Reject` or `Cancel` cards.<br>• **Segmented Tabs:** `Expenses` (chronological feed with `"Edited"` badges) \| `Balances` (Simplified / Pairwise breakdown + `"Why?"` expander + Settle CTA per row) \| `Activity` (full group audit feed).<br>• **Floating `+ Add Expense` CTA.** |
| **4. Add / Edit Expense Sheet** | Amount + Currency pill, Description, Date, `Paid by [You ▾]` (opens multi-payer selector), `Split [Equally ▾]` (opens Equal / Exact / % / Shares selector with live validation counter), Notes, Save CTA. |
| **5. Transaction Details** | Full expense summary (Amount, Payers, Split breakdown per member, Notes), `Edit` & `Delete` actions, and **Full Edit History timeline** directly on screen showing creator + every before/after field diff with actor & timestamp. |
| **6. Settle Up Sheet** | Auto-refreshes balances on open. Shows Counterparty selector, Currency, editable Amount (pre-filled with suggested balance), **Recipient's Payout Details Card** (Preferred first, 1-tap Copy account # & Copy amount), Payment Method (`Cash` / `Bank Transfer`), Note, and **Record Settlement** CTA. |
| **7. Group Settings & Members** | Edit group name, Default Currency, Simplify Debts toggle, Add Member by Email, Member list (with `Invited` badges, Resend Invite, view member Payout Details, Remove/Leave with balance guardrail), Archive Group. |
| **8. Profile & Payout Details** | Edit Display Name, Sign Out, and manage **My Payout Methods** (list of Bank/Venmo/GCash/Easypaisa/etc., Preferred star, Add/Edit/Delete with receive-only safety notice). |

---

## 7. Non-Functional Requirements & Security/Privacy Guardrails

* **PWA Installability:** Valid `manifest.webmanifest`, app icons, viewport configuration, and service worker supporting clean home-screen installation and fast repeat shell loading (note: offline *write* queuing is out of scope for MVP; show a clean offline banner when network is unavailable).
* **Performance Targets:** First Contentful Paint `< 1.5s` on 4G mobile; expense save & balance recalculation p95 API latency `< 400ms`.
* **Accounting Precision, Bounds & Fault Isolation:**
  * 100% integer minor-unit persistence (`BIGINT` / 64-bit integer) across database, API payloads, and UI calculations; zero floating-point currency arithmetic.
  * Single-entry maximum cap `MAX_AMOUNT_MINOR = 1,000,000,000,000` minor units (e.g., `$10,000,000,000.00` USD, `¥1,000,000,000,000` JPY, `KD 1,000,000,000.000` KWD) enforced across `@splitwiser/shared`, `ExpensesService` (create & edit), `SettlementsService` (create), and live frontend inputs (`400 AMOUNT_TOO_LARGE` with `"Amount is too large. The maximum for a single entry is <formatted max>."`); negative amounts and comma decimals (`"4,05"`) are rejected explicitly rather than silently coerced.
  * 64-bit `BigInt64Array` subset sums in exact debt-simplification DP so high-denomination currencies (`PKR`, `IDR`, `VND`) exceeding `Int32` (`2,147,483,647` minor units) never wrap or overflow.
  * Preview-to-save Largest Remainder penny parity via client-generated canonical `draftExpenseId` (`exp_<24 hex chars>`) persisted verbatim on expense creation.
  * Per-currency ledger fault isolation in `computeGroupBalances()` so a single corrupted/imbalanced currency surfaces an isolated integrity notice without breaking healthy currencies, paired with settlement `idempotencyKey` payload verification (`409 IDEMPOTENCY_KEY_MISMATCH`) and frontend `ErrorBoundary` `resetKey` (`userId:activeSection:selectedGroupId`) recovery.
* **Authentication, Password & Token Security:**
  * **Password Hashing:** User passwords (min 8 characters) MUST be hashed with **bcrypt** (cost factor `>= 10`)—never stored or logged in plaintext.
  * **Single-Use Hashed Tokens:** All email verification (24-hour expiry), invite (7-day expiry), and password reset (15-minute expiry) tokens MUST be cryptographically random (`>= 256` bits), **SHA-256 hashed at rest**, and single-use (invalidated immediately upon consumption).
  * **Mandatory Email Verification Gate:** Unverified accounts (`email_verified_at = null`, `status = INVITED`) MUST be blocked at the server from signing in or accessing any groups, expenses, settlements, or payout details until email ownership is verified.
  * **Session Security & Revocation:** Authenticated sessions MUST use `HttpOnly`, `Secure`, `SameSite` session cookies, and all `/api/*` responses MUST emit `Cache-Control: no-store` to prevent intermediary or browser caching of authenticated payloads. Session tokens are HMAC-SHA256 signed (`sws1.` format) and bound to a non-reversible fingerprint of the user's current bcrypt password hash (`pvh`), enabling continuous session recovery across serverless cold starts without weakening explicit logout revocation or password-reset invalidation. Completing a password reset rotates `pvh` and MUST immediately revoke all active sessions for that user.
  * **Brute-Force, Rate Limiting & Anti-Enumeration:** Login endpoints MUST enforce multi-dimensional brute-force rate limiting associated with **email, device, and IP** (`(email, ip, device)`, `(email, ip)`, `(email, device)`, per-device, per-IP, and a higher global per-email ceiling so a single attacker cannot DoS-lock a legitimate user signing in from another device or network). Registration, verification/invite resends, and password-reset endpoints MUST likewise be rate-limited to prevent credential stuffing and inbox flooding. Forgot-password requests MUST always display a direct *"Check your inbox — we've sent a password reset link..."* confirmation even when the email does not exist, and MUST apply identical rate limits to existing and non-existent emails (zero account enumeration).
* **Authorization & PII Protection:** Strict server-side authorization on every group, expense, settlement, and payout endpoint:
  * Users can ONLY read/write groups where they are an active, accepted member (`invite_status = ACCEPTED`, `left_at = null`). Pending invitees can only view and accept/decline their own invitation.
  * Payout details are strictly scoped to authenticated `ACTIVE` peers who share at least one group where **both** users have accepted membership (`invite_status = ACCEPTED`, `left_at = null`, `FR-PAY-04`); pending or declined invitations MUST NEVER grant payout access (`403 Forbidden`). Payout details are encrypted at rest and always transmitted over HTTPS/TLS.
* **Audit Immutability:** `ExpenseRevision` records and `Settlement` records are append-only/immutable at the application layer—no hard deletes of financial history.
* **Accessibility:** Minimum 44×44px touch targets on mobile, WCAG AA contrast on balance colors (never rely on color alone—always pair with `"You owe"` / `"Owes you"` text labels).

---

## 8. Open Engineering Handoff Decisions

The following implementation details are intentionally left to engineering (with product constraints noted):

1. **Tech Stack & Hosting:** Frontend framework, PWA tooling, backend runtime, and relational database (must support ACID transactions for expense + revision writes and optimistic locking).
2. **Sync Refresh Cadence:** Whether to rely purely on navigation/focus/manual refresh (`FR-SYNC-03`) or add optional lightweight background polling (e.g., every 60s on active Group screen)—explicitly **no WebSockets/live sync** for MVP.
3. **Transactional Email Provider:** Provider choice for email verification links, group invites, password reset emails, and settlement confirmation emails (must deliver auth/reset links within `< 5s` p95 with high inbox deliverability).
4. **Debt Simplification Algorithm Variant:** Exact subset-partitioning for groups with `<= 12` non-zero members per currency (achieving the global minimum transfer count), with a deterministic greedy largest-debtor-to-largest-creditor fallback for larger groups (`> 12` non-zero members). Known limitation: because global min-cash-flow partitioning is NP-hard, the `> 12`-member greedy fallback may occasionally produce a few extra transfers compared to the theoretical global minimum while strictly preserving all `FR-BAL-03` invariants (`<= M - 1` transfers, zero cycles, 100% exact net balances).
5. **Curated Initial Currency List:** Final JSON/enum list of ~25–35 common ISO 4217 currencies (must include USD, EUR, GBP, CAD, AUD, PKR, PHP, INR, AED, SAR, SGD, MYR, JPY, KRW, CHF, MXN, BRL, THB, IDR, VND, etc., with exact ISO minor-unit exponents and symbols).
6. **Session Management Strategy:** Server-backed `HttpOnly`, `Secure`, `SameSite` session cookies paired with `Cache-Control: no-store` on `/api/*` and HMAC-SHA256 signed session tokens (`sws1.`) bound to the user's password-hash version (`pvh`) for seamless serverless cold-start continuity without weakening explicit logout revocation or immediate invalidation of all active sessions on password reset (recommended duration: long-lived 30-day rolling session so mobile PWA users rarely re-authenticate).

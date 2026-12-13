# User Stories & Acceptance Criteria

Every user story below serves a specific job in [`docs/jobs-to-be-done.md`](./jobs-to-be-done.md), uses an exact role from [`docs/app-roles.md`](./app-roles.md), and is honestly marked **`Implemented`** or **`Not implemented`** against the current app.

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
As a **Group Organizer**, I want to create a multi-currency group, invite registered or unregistered friends by email immediately, and manage member invitations safely, so that we can start tracking shared expenses right away.

**Acceptance Criteria:**
- **Normal flow (group creation & inviting an unregistered friend):** Given I am signed in, when I create a group named `"Lisbon Trip"` with default currency `EUR`, **Simplify Debts** turned on, and add an unregistered friend `"  Omar@Example.COM "` with display name `"Omar"`, then the group is created immediately, Omar appears as an invited member under `omar@example.com` with a 7-day invite link sent to his email, and I can start splitting expenses with him right away.
- **Invalid input (malformed email):** Given I am adding a member to a group, when I enter an invalid email such as `"not-an-email"` or `"a@b"`, then the form rejects the entry with a clear validation message and does not add a member or send an invite.
- **Boundary (duplicate email with different capitalization or spaces):** Given `omar@example.com` is already in the group, when I try to add `"  OMAR@example.com  "`, then the app recognizes it as the same person and prevents creating a duplicate member.
- **Carrying on after a typo or unwanted invitation:** Given I mistyped an unregistered friend's email address, when I open **Group Settings**, then I cannot edit their email in place (preventing accidental reassignment); instead I can add the correct email, update affected expenses to the right person, and remove the mistyped member once their balance is zero. If I invited an existing SplitWiser user who has not yet accepted, I can cancel their pending invitation at any time.

---

### User Story S-2 (serves J-2, Implemented)
As a **Group Organizer**, I want to log single-payer and multi-payer expenses across Equal, Exact, Percentage, and Shares split modes with exact currency math and clear validation, so that every participant's share is fair and previewed pennies match the saved ledger.

**Acceptance Criteria:**
- **Normal flow (quick equal split & all 4 split modes):** Given I tap **+ Add Expense** inside a group, when I enter `45.00` and `"Airport Taxi"`, then it defaults to paid 100% by me, split equally among active group members in the group's default currency, and saves cleanly; switching to **Exact**, **Percentage**, or **Shares** and choosing one or multiple payers saves each member's exact share summing to the full expense total.
- **Invalid input (commas in monetary amounts):** Given I type `"4,05"` in an amount field (such as a European comma decimal), when I preview or try to save the expense, then the app blocks submission with `"Commas are not supported. Use a dot (.) for decimals, e.g., 4.05."` instead of misreading it as `$405.00`.
- **Invalid input (zero, negative, or mismatched splits):** Given I enter `0` or a negative amount (displaying `"Amount must be greater than zero."`), OR enter Exact shares that do not add up to the total, OR enter Percentages that do not add up to `100%`, OR enter `0` for every participant's weight in Shares mode, OR enter payer amounts that do not add up to the total, when I try to save, then validation blocks submission with a clear message and leaves the group ledger unchanged.
- **Boundary value (penny rounding matches live preview):** Given I enter a `$10.00` expense split equally 3 ways, when the Add Expense screen previews shares of `$3.34`, `$3.33`, and `$3.33` and I tap **Save**, then the saved expense assigns `$3.34` to the exact same person shown in the preview, and total shares add up to `$10.00` to the penny.
- **Boundary value (zero-decimal currencies & very large group totals):** Given I log a `JPY` or `KRW` expense, when I enter `1200.5`, then it is rejected because those currencies do not use decimals, while `1200` saves cleanly as `¥1,200`. Given a group accumulates very large balances in high-denomination currencies such as `PKR`, `IDR`, or `VND` (in the billions), when balances and simplified repayments are calculated, then totals remain exact without rounding drift or calculation errors.
- **Boundary value (single-entry maximum amount):** Given the single-entry maximum is `$10,000,000,000.00` in `USD`, `¥1,000,000,000,000` in `JPY`, or `KD 1,000,000,000.000` in `KWD`, when I enter the exact maximum (`10000000000` in `USD`), then the expense saves normally; when I enter any larger amount (such as `10000000000.01` in `USD` or `1000000000001` in `JPY`) while creating or editing an expense, then both inline validation and saving reject it with `"Amount is too large. The maximum for a single entry is <formatted maximum>."` (for example, `"Amount is too large. The maximum for a single entry is $10,000,000,000.00."`).

---

### User Story S-3 (serves J-3, Implemented)
As an **Accepted Group Member**, I want to edit, delete, and restore shared expenses with a permanent field-level Edit History and protection against simultaneous overwrites, so that every change is transparent and teammates never silently erase each other's edits.

**Acceptance Criteria:**
- **Normal flow (editing & viewing field-level Edit History):** Given an existing expense of `€100.00`, when I edit the total to `€105.00` and update a payer's contribution, then the expense displays an `"Edited"` badge on the group feed and records a permanent **Edit History** entry directly on the Transaction Details screen showing my name, when I made the change, and the exact before → after changes for every modified field.
- **Normal flow (deleting & restoring an expense):** Given an active expense contributing to group balances, when I delete it, then it is immediately excluded from group balances and simplified repayments while recording the deletion in Edit History; when any accepted member taps **Restore**, it returns to active balances and records the restoration in Edit History.
- **Carrying on after a simultaneous edit by a teammate:** Given two members open the same expense at the same time and Member A saves first, when Member B tries to save their older copy, then the app blocks the overwrite and displays a reload banner (*"Updated by [Editor]..."*) so Member B can load the latest version and re-apply their change without silent data loss.

---

### User Story S-4 (serves J-4, Implemented)
As an **Accepted Group Member**, I want to view separate per-currency net balances, switch between Simplified Debts and Pairwise balances, expand "How is this calculated?", and keep healthy currencies usable even if a single currency or screen encounters a problem, so that I always know the exact repayments needed.

**Acceptance Criteria:**
- **Normal flow (separate currencies & explainable simplification):** Given a group has active `USD` and `EUR` expenses, when I open the **Balances** tab, then `USD` and `EUR` balances are calculated and displayed completely separately (never converted into another currency), each currency's member balances net to exact zero, and every simplified repayment includes an expandable **"How is this calculated?"** breakdown of each person's net balance.
- **Boundary value (small vs. large groups in Simplified Debts):** Given **Simplify Debts** is turned on in a currency with up to 12 people holding non-zero balances, when repayments are calculated, then the app finds the fewest possible transfers. Given a larger group with more than 12 people holding non-zero balances in a currency, when repayments are calculated, then the app still produces a clean, cycle-free set of repayments that settles every person's exact net balance.
- **Boundary value (multi-payer Pairwise view):** Given **Simplify Debts** is turned off and a `$100` five-way equal dinner (`$20` each) was paid `$60` by Alice and `$40` by Bob, when Pairwise repayments are shown, then the other three diners get 3 clean repayments (two owe Alice `$20` each; one owes Bob `$20`) matching everyone's exact net balance without unnecessary split micro-transfers.
- **Carrying on when one currency has a data issue:** Given one currency in a group (such as `EUR`) encounters a balance inconsistency while another currency (`USD`) is valid, when I view the group, then `EUR` shows an isolated data-issue notice without crashing the screen, and `USD` balances, expenses, and settlements continue working normally.
- **Carrying on after a screen error:** Given an unexpected display error happens inside a group screen and shows a recovery fallback, when I open **Profile**, switch to another group, or switch accounts, then the app clears the error screen automatically without requiring a full page reload.

---

### User Story S-5 (serves J-5, Implemented)
As an **Accepted Group Member**, I want to store receive-only payout methods, copy an accepted group peer's payout details in one tap inside Settle Up, and complete two-sided manual settlements safely, so that repayments are accurate and mutually confirmed.

**Acceptance Criteria:**
- **Normal flow (saving & copying payout details):** Given I open **Profile → Payout Methods**, when I add a Bank/IBAN or mobile wallet receiving method (under the persistent receive-only safety warning against entering card numbers, CVVs, or PINs) and star it as **Preferred**, then any accepted peer in a shared group sees it first inside **Settle Up** and can copy the account identifier in one tap with `"Copied"` feedback.
- **Normal flow (two-sided settlement confirmation & fresh balances):** Given I owe Maya `€38.33`, when I open **Settle Up**, then the app first refreshes live group balances and pending settlements; when I record `€38.33` by Bank Transfer or Cash (full or partial), the settlement enters pending confirmation without changing confirmed balances yet. I cannot confirm my own settlement; only Maya (the other party) can tap **Confirm** (updating confirmed balances) or **Reject** (with an optional note), while I can **Cancel** it while pending.
- **Boundary value (partial payment, overpayment & single-entry maximum):** Given I owe `$50.00`, when I record and Maya confirms `$20.00`, then my remaining debt drops cleanly to `$30.00`; if I record `$60.00` (more than I owe), the app warns me while still allowing confirmation, flipping the balance so Maya now owes me `$10.00`. If I enter a settlement amount larger than the single-entry maximum (such as `$10,000,000,000.01` in `USD`), then both inline Settle Up validation and submission reject it with `"Amount is too large. The maximum for a single entry is <formatted maximum>."`.
- **Carrying on after a duplicate click or interrupted retry:** Given I submit a settlement and tap again or retry after a slow connection, when the details match my original submission, then the app returns the existing settlement without creating a duplicate; if I changed the amount or payment method before retrying that same submission, the app automatically refreshes pending settlements and lets me inspect what was already recorded before submitting a genuinely new settlement.

---

### User Story S-6 (serves J-6, Implemented)
As an **Accepted Group Member**, I want to sign up and sign in with an email and password after verifying my email address, recover a forgotten password safely, and stay protected against guessing attacks, so that I can access my ledgers from any browser, phone, or incognito window securely.

**Acceptance Criteria:**
- **Invalid input (short password):** Given I am registering or resetting my password, when I enter a password shorter than 8 characters, then the app rejects it with a clear validation message and does not create an account or change my password.
- **Mandatory email verification before signing in:** Given I just registered a new account and have not yet clicked my 24-hour verification link, when I try to sign in with my email and password, then sign-in is blocked with a reminder to verify my email first and I cannot view any groups. Once I click the single-use verification link (even in a different browser or phone), my account is verified and email + password sign-in works anywhere.
- **Private Forgot Password & signing out all devices:** Given I submit either an existing or non-existent email address on **Forgot Password**, when I submit the form, then the screen always shows `"Check your inbox — we've sent a password reset link..."` without revealing whether an account exists, and applies the same request limits in both cases. When I open the 15-minute single-use reset link and set a new password, all previously signed-in browsers and devices are immediately signed out.
- **Protection against repeated sign-in guesses:** Given someone makes repeated failed sign-in attempts against an email address, when too many failed attempts occur from the same device or network, then further attempts are temporarily throttled—blocking password guessing while allowing the legitimate account owner to sign in normally from a separate device and network.
- **Staying signed in & signing out cleanly:** Given I am signed in on my browser or mobile home-screen app, when I reload the page or return later, then I stay signed in seamlessly; if my sign-in expires or is tampered with, I am safely returned to Sign In, and tapping **Sign Out** or resetting my password ends access immediately.

---

### User Story S-7 (serves J-7, Implemented)
As a **Pending Group Invitee**, I want to review incoming group invitations and accept or decline them before sharing my payout details or being included in expenses, so that unsolicited group invites can never expose my bank details or trap me in shared debts.

**Acceptance Criteria:**
- **Normal flow (reviewing an incoming invitation):** Given I already have a verified SplitWiser account with saved payout methods and another user adds my email to a new or existing group, when the invite is sent, then I am not enrolled automatically—the invitation appears in my **Group Invitations** panel showing the group name and who invited me.
- **Strict privacy & ledger protection while pending:** Given my group invitation is still waiting for my response, when any member of that group tries to view my payout details, then my details stay completely hidden; when any member tries to include me as a payer or participant in a new expense or settlement, then the app blocks the action.
- **Carrying on (one-tap decline or accept):** Given a pending group invitation, when I tap **Decline**, then the invitation is declined cleanly with zero residual debt and my payout details remain hidden. When I instead tap **Accept**, I join the group with full access to its ledger and accepted group peers can now view my payout details when settling up.

---

### User Story S-8 (serves J-8, Implemented)
As an **Invited Non-User (Unregistered Friend)**, I want my pre-existing groups, expenses, balances, and pending settlements tied to my email address to appear automatically once I verify that the email is mine, so that I pick up right where my friends started without manual claiming.

**Acceptance Criteria:**
- **Normal flow (inheriting groups via invite link or independent signup):** Given Maya invited `sam@example.com` to Group A and Omar invited `sam@example.com` to Group B (without showing either group to the other), when Sam either opens a 7-day **Accept Invite & Set Password** link and sets a password OR registers independently with `sam@example.com` and clicks his 24-hour verification link, then Sam confirms his display name and immediately sees both Group A and Group B with all expenses, balances, and pending settlements intact.
- **Security boundary (unverified signup cannot view invited groups):** Given `sam@example.com` has been invited to Group A, when someone else registers with `sam@example.com` without verifying ownership of that email address, then they are blocked from signing in and see zero groups, expenses, or balances.
- **No manual account claiming:** Given any signed-in user explores the app, when they look for a way to manually claim or merge another email's placeholder profile, then no such option exists.

---

### User Story S-9 (serves J-9, Implemented)
As a **Group Organizer**, I want to archive completed groups as read-only and prevent members from leaving or being removed while unsettled balances or pending settlements exist, so that historical records stay intact and no one disappears mid-debt.

**Acceptance Criteria:**
- **Normal flow (archiving & read-only enforcement):** Given a group is active, when I tap **Archive Group**, then if any unsettled balances or pending settlements exist, a clear warning is shown first and the archived group displays a `"Has unsettled balances"` badge; once archived, the group moves under **Archived Groups**, remains readable for past records, and blocks new expenses, edits, and settlements until unarchived.
- **Boundary (blocking departure mid-debt):** Given a member has a non-zero confirmed balance in any currency OR at least one settlement waiting for confirmation in the group, when they try to leave or I try to remove them, then the app blocks the action and clearly explains which unsettled currencies or pending settlements must be resolved first. Once all currencies reach zero and zero pending settlements remain, leaving or removal succeeds while historical expenses keep their display name for clarity.

---

## Not Implemented Stories (Future Roadmap)

### User Story S-10 (serves J-10, Not implemented)
As an **Accepted Group Member**, I want to convert multi-currency group balances into a single settlement currency using an agreed or live exchange rate, so that I can pay back a multi-country trip in one transfer.

**Acceptance Criteria (Planned — Not implemented):**
- Given a group has non-zero `USD` and `EUR` balances, when I select a target settlement currency and confirm an exchange rate, then the app calculates a clear converted repayment amount without overwriting the original expense currencies. *(Currently each currency is kept strictly separate.)*

---

### User Story S-11 (serves J-11, Not implemented)
As a **Group Organizer**, I want to upload a photo of a restaurant or grocery receipt and automatically extract line items, tax, and tip to assign per diner, so that I can split itemized bills without manual arithmetic.

**Acceptance Criteria (Planned — Not implemented):**
- Given I upload a receipt photo while adding an expense, when scanning finishes, then individual line items appear for per-member assignment with proportional tax and tip distribution. *(Planned for a future release.)*

---

### User Story S-12 (serves J-12, Not implemented)
As an **Accepted Group Member**, I want live automatic updates whenever another group member adds an expense or confirms a settlement, so that my group view updates instantaneously without manual refresh.

**Acceptance Criteria (Planned — Not implemented):**
- Given two members have the same group open simultaneously, when Member A logs an expense or confirms a settlement, then Member B's screen updates within 2 seconds without tapping Refresh. *(Currently the app refreshes on tab focus, via the Refresh button, and before opening Settle Up, while protecting edits from silent overwrites.)*

---

### User Story S-13 (serves J-12, Not implemented)
As an **Accepted Group Member**, I want verification links, group invites, password resets, and settlement alerts delivered directly to my real email inbox, so that everyone receives notifications in their personal email client.

**Acceptance Criteria (Planned — Not implemented):**
- Given real email delivery is enabled, when I register, invite a friend, request a password reset, or record a settlement, then a real email arrives in the recipient's inbox within seconds. *(Currently local runs provide a built-in **Dev Mail Inbox** so every email flow can be tested with zero external setup, while the hosted public demo provides ready-to-use demo accounts.)*

---

### User Story S-14 (serves J-12, Not implemented)
As a **Group Organizer**, I want group data stored permanently in managed cloud hosting rather than temporary demo storage, so that hosted online groups retain all expenses and settlements indefinitely across restarts.

**Acceptance Criteria (Planned — Not implemented):**
- Given permanent cloud storage is connected for a hosted deployment, when group members log expenses or confirm settlements and return days later after a hosting restart, then all groups, expenses, edit histories, and settlements remain intact. *(Currently local runs store data on your computer, while the hosted public preview resets demo changes when its temporary environment restarts.)*

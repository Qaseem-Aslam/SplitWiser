# SplitWiser — Database Architecture & PostgreSQL Migration Guide

## 1. Architectural Overview (Hexagonal / Ports & Adapters)

SplitWiser's persistence layer in `apps/api/src/database/` follows a strict **Ports-and-Adapters (Hexagonal)** architecture integrated natively into **NestJS Dependency Injection**.

All NestJS feature modules and domain services depend **exclusively** on database-agnostic TypeScript interfaces (`IDatabaseProvider`, `IUnitOfWork`, and the 9 typed repository interfaces in `apps/api/src/database/interfaces/repositories.ts`) injected via `@Inject(DATABASE_PROVIDER)`. Zero SQLite imports, SQL strings, or dialect-specific error codes leak outside `apps/api/src/database/adapters/sqlite/`.

```mermaid
flowchart TB
  subgraph NestJS["NestJS Feature Modules (Auth, Groups, Expenses, Settlements, Payouts)"]
    S1["AuthService"]
    S2["GroupsService"]
    S3["ExpensesService"]
    S4["SettlementsService"]
    S5["PayoutsService"]
  end

  subgraph Ports["Database Ports (Zero SQL / Zero Driver Imports)"]
    Token["@Inject(DATABASE_PROVIDER)"]
    Provider["IDatabaseProvider & IUnitOfWork"]
    Repos["IRepositories (9 Typed Repository Interfaces)"]
    Errors["DatabaseError / UniqueConstraintError / ImmutabilityViolationError"]
  end

  subgraph Factory["NestJS DatabaseModule.forRoot() + factory.ts"]
    Switch["DB_DRIVER = sqlite | postgres"]
  end

  subgraph Adapters["Database Adapters"]
    SQLite["adapters/sqlite/ (Node.js >=22.13.0 built-in node:sqlite, WAL, BEGIN IMMEDIATE queue)"]
    Postgres["adapters/postgres/ (Future drop-in PostgreSQL adapter via pg / postgres)"]
  end

  S1 --> Token
  S2 --> Token
  S3 --> Token
  S4 --> Token
  S5 --> Token
  Token --> Provider
  Provider --> Repos
  Provider --> Errors
  Switch --> SQLite
  Switch -. "DB_DRIVER=postgres" .-> Postgres
  SQLite -. implements .-> Provider
  Postgres -. implements .-> Provider
```

### Module Layout (`apps/api/src/database/`)

| Path | Responsibility |
| :--- | :--- |
| `tokens.ts` | NestJS DI symbols (`DATABASE_PROVIDER`, `DATABASE_CONFIG`). |
| `interfaces/repositories.ts` | Pure TypeScript contracts for all 9 repositories, `IRepositories`, `IUnitOfWork`, `IDatabaseProvider`, and `DatabaseConfig`. |
| `interfaces/errors.ts` | Driver-agnostic persistence error hierarchy (`UniqueConstraintError`, `ForeignKeyConstraintError`, `CheckConstraintError`, `ImmutabilityViolationError`). |
| `database.module.ts` | Global NestJS `@Module()` (`DatabaseModule.forRoot()`) that instantiates the configured adapter, runs pending migrations before downstream services initialize, and closes connections on `OnModuleDestroy`. |
| `factory.ts` | Environment-driven provider factory (`DB_DRIVER`, `DB_PATH`, `DATABASE_URL`). |
| `adapters/sqlite/` | Node.js `>=22.13.0` built-in `node:sqlite` (`DatabaseSync`) adapter: WAL mode, `PRAGMA foreign_keys = ON`, serialized async transaction queue, nested `SAVEPOINT` support, versioned migrations, and all 9 repository implementations. |
| `seed.ts` | Idempotent demo data seeder (`seedDemoData`) aligned with PRD journeys and Signal Rail UI. |
| `cli-migrate.ts` / `cli-seed.ts` | CLI entrypoints wired to `npm run db:migrate` and `npm run db:seed`. |

---

## 2. Entity-Relationship Diagram

```mermaid
erDiagram
  users ||--o{ group_members : "belongs to"
  users ||--o{ sessions : "authenticates"
  users ||--o{ payout_methods : "receives via"
  users ||--o{ groups : "creates"
  users ||--o{ expenses : "creates"
  users ||--o{ expense_payers : "pays"
  users ||--o{ expense_splits : "owes"
  users ||--o{ expense_revisions : "actors"
  users ||--o{ settlements : "from / to / initiates"
  users ||--o{ group_activities : "performs"

  groups ||--o{ group_members : "has"
  groups ||--o{ magic_links : "optional invite target"
  groups ||--o{ expenses : "contains"
  groups ||--o{ settlements : "contains"
  groups ||--o{ group_activities : "logs"

  expenses ||--|{ expense_payers : "paid by"
  expenses ||--|{ expense_splits : "split across"
  expenses ||--|{ expense_revisions : "append-only audit"
  expenses ||--o{ group_activities : "referenced by"

  settlements ||--o{ group_activities : "referenced by"

  users {
    text id PK
    text email UK "canonical lower(trim(email))"
    text display_name
    text status "INVITED | ACTIVE"
    text password_hash "nullable bcrypt hash (Migration 002)"
    text email_verified_at "nullable ISO timestamp (Migration 002)"
    text created_at
    text updated_at
  }

  magic_links {
    text id PK
    text token_hash UK "SHA-256 hex digest"
    text email "canonical"
    text purpose "LOGIN | INVITE | EMAIL_VERIFICATION | PASSWORD_RESET"
    text group_id FK "nullable"
    text expires_at
    text used_at "nullable, single-use"
    text created_at
  }

  sessions {
    text id PK
    text token_hash UK "SHA-256 hex digest"
    text user_id FK
    text expires_at
    text created_at
  }

  groups {
    text id PK
    text name
    text default_currency "ISO 4217 (3 chars)"
    integer simplify_debts "0 | 1"
    integer is_archived "0 | 1"
    text created_by FK
    text created_at
    text updated_at
  }

  group_members {
    text group_id PK,FK
    text user_id PK,FK
    text invite_status "PENDING | ACCEPTED (Migration 003)"
    text invited_by FK "nullable inviter user_id (Migration 003)"
    text joined_at
    text left_at "nullable; preserves audit history"
  }

  expenses {
    text id PK
    text group_id FK
    text title
    integer total_amount "64-bit minor units > 0"
    text currency_code "ISO 4217"
    text expense_date "YYYY-MM-DD"
    text notes
    text split_mode "EQUAL | EXACT | PERCENTAGE | SHARES"
    integer version "optimistic lock >= 1"
    integer is_deleted "0 | 1"
    text created_by FK
    text created_at
    text updated_at
  }

  expense_payers {
    text expense_id PK,FK
    text user_id PK,FK
    integer amount_paid "64-bit minor units > 0"
  }

  expense_splits {
    text expense_id PK,FK
    text user_id PK,FK
    integer amount_owed "64-bit minor units >= 0"
    integer input_value "nullable exact / bps / weight*100"
  }

  expense_revisions {
    text id PK
    text expense_id FK
    integer revision_number "unique per expense"
    text event_type "CREATED | UPDATED | DELETED | RESTORED"
    text actor_user_id FK
    text timestamp
    text snapshot_json "full ExpenseSnapshot JSON"
    text diffs_json "FieldDiff[] JSON"
  }

  settlements {
    text id PK
    text group_id FK
    text from_user_id FK
    text to_user_id FK
    text initiated_by FK
    integer amount "64-bit minor units > 0"
    text currency_code
    text payment_method "CASH | BANK_TRANSFER"
    text payout_method_label "nullable"
    text note
    text status "PENDING_CONFIRMATION | CONFIRMED | REJECTED | CANCELLED"
    text rejection_note "nullable"
    text idempotency_key "unique per group when non-null"
    text created_at
    text resolved_at "nullable"
    text resolved_by FK "nullable"
  }

  payout_methods {
    text id PK
    text user_id FK
    text method_type "BANK_IBAN | VENMO | GCASH | EASYPAISA | ..."
    text account_holder_name
    text account_identifier
    text institution_name "nullable"
    text label "nullable"
    text notes "nullable"
    integer is_preferred "at most one 1 per user"
    text created_at
    text updated_at
  }

  group_activities {
    text id PK
    text group_id FK
    text event_type
    text actor_user_id FK
    text subject_expense_id FK "nullable"
    text subject_settlement_id FK "nullable"
    text summary
    text metadata_json
    text created_at
  }
```

---

## 3. PRD Invariants Enforced at the Persistence Layer

| PRD Requirement | Invariant | Enforcement Mechanism |
| :--- | :--- | :--- |
| **FR-EXP-06 / NFR** | Zero floating-point currency math | All monetary columns (`total_amount`, `amount_paid`, `amount_owed`, `amount`) use 64-bit `INTEGER` with `CHECK (typeof(col) = 'integer')` in SQLite (maps to `BIGINT` in PostgreSQL). |
| **FR-AUTH-02** | Canonical email uniqueness | Repositories canonicalize (`trim().toLowerCase()`) before read/write; DB enforces `UNIQUE`, `CHECK (email = lower(trim(email)))`, and `idx_users_email_lower`. |
| **FR-AUTH-01 / NFR** | No raw secrets at rest & DTO isolation | `users.password_hash` stores bcrypt hashes only and is exposed exclusively via auth-internal `UserAuthRecord` (`findAuthByEmail` / `findAuthById`) — never on the shared `User` DTO. `magic_links.token_hash` and `sessions.token_hash` store SHA-256 hex hashes only. `magicLinks.consume()` uses an atomic `UPDATE ... WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?` so concurrent requests can never double-consume a verification/reset/invite token. |
| **FR-SYNC-02** | No silent concurrent overwrites | `expenses.updateWithOptimisticLock()` executes `UPDATE ... WHERE id = ? AND version = ? AND is_deleted = 0` and increments `version` atomically. On conflict, returns `{ updated: false, reason: 'VERSION_CONFLICT', currentExpense }` for HTTP `409 Conflict`. |
| **FR-HIST-01** | Append-only audit history | `IExpenseRevisionRepository` exposes only `append()` and `listByExpenseId()`; SQLite `BEFORE UPDATE` / `BEFORE DELETE` triggers additionally abort any mutation attempt. |
| **FR-SET-02 / FR-SET-06** | Settlement idempotency & immutability | Partial unique index `idx_settlements_group_idempotency` on `(group_id, idempotency_key) WHERE idempotency_key IS NOT NULL`. `transitionStatus()` atomically updates `WHERE id = ? AND status = 'PENDING_CONFIRMATION'`; DB triggers abort any mutation or deletion once resolved. |
| **FR-PAY-01 / FR-PAY-04** | Single preferred method & consent-gated group-peer privacy | Partial unique index `idx_payout_methods_one_preferred_per_user` guarantees at most one `is_preferred = 1` per user. `groups.usersShareActiveGroup(viewerId, targetUserId)` performs an indexed self-join on `group_members` + `users` requiring BOTH users to have `status = 'ACTIVE'`, `left_at IS NULL`, and `invite_status = 'ACCEPTED'` in a common group—preventing unconsented payout exposure from pending invitations. |
| **FR-GRP-04** | Preserve departed member audit names | `group_members.left_at` records soft departure instead of hard deletion; `getMembers(groupId, { includeDeparted: true })` retrieves historical member names for expenses and revisions. |

### Versioned Schema Migrations

| Version | File | Summary |
| :--- | :--- | :--- |
| `1` | `migrations/001_initial_schema.ts` | Initial 12-table SplitWiser schema, minor-unit integer constraints, partial unique indexes, and append-only/immutability triggers. |
| `2` | `migrations/002_password_auth.ts` | Adds `users.password_hash` (nullable bcrypt hash) and `users.email_verified_at` (backfilled to `created_at` for existing `ACTIVE` users), and rebuilds `magic_links` in-place (preserving rows and indexes) to expand `purpose` to `'LOGIN' \| 'INVITE' \| 'EMAIL_VERIFICATION' \| 'PASSWORD_RESET'`. |
| `3` | `migrations/003_group_member_invites.ts` | Adds `group_members.invite_status` (`'PENDING' \| 'ACCEPTED'`, defaulting existing rows to `'ACCEPTED'`), `group_members.invited_by`, partial index `idx_group_members_user_invite_status`, and rebuilds `group_activities` (preserving rows and indexes) to allow `'MEMBER_INVITE_ACCEPTED'` and `'MEMBER_INVITE_DECLINED'`. |

---

## 4. SQLite Concurrency & Transaction Serialization

Node.js `>=22.13.0`'s unflagged built-in `node:sqlite` (`DatabaseSync`) runs synchronously on a single connection with zero native C++ build dependencies (avoiding `node-gyp` failures on Windows). To safely serve concurrent async NestJS HTTP requests over that connection, `SqliteConnectionManager` combines three mechanisms:

1. **Top-Level Transaction Queue (`txQueue`)**: Top-level `db.transaction(async (repos) => ...)` calls acquire a promise mutex before issuing `BEGIN IMMEDIATE`, ensuring two concurrent async requests never collide with `SQLITE_ERROR: cannot start a transaction within a transaction`.
2. **Re-Entrant Nested Savepoints (`AsyncLocalStorage`)**: Calls to `db.transaction()` nested inside an already-open transaction in the same async call stack transparently use `SAVEPOINT sp_N` / `RELEASE SAVEPOINT` / `ROLLBACK TO SAVEPOINT` instead of deadlocking on the outer mutex.
3. **Dirty-Read Prevention (`runInConnection`)**: Standalone repository reads/writes invoked outside a transaction wait on `txQueue` whenever another request owns an active transaction, preventing uncommitted writes from leaking across requests.

Connection pragmas enabled at boot:
- `PRAGMA journal_mode = WAL;`
- `PRAGMA foreign_keys = ON;`
- `PRAGMA busy_timeout = 5000;`
- `PRAGMA synchronous = NORMAL;`

---

## 5. Step-by-Step Guide: Swapping SQLite to PostgreSQL

Because every NestJS service injects `IDatabaseProvider` via `DATABASE_PROVIDER`, migrating from SQLite to PostgreSQL requires **zero changes to any NestJS controller, service, guard, or shared domain module**.

### Step 1: Install PostgreSQL Driver
```bash
npm install pg --workspace=@splitwiser/api
npm install -D @types/pg --workspace=@splitwiser/api
```

### Step 2: Create `apps/api/src/database/adapters/postgres/`
Mirror the SQLite adapter layout:
- `postgres.provider.ts` — Implements `IDatabaseProvider` (`driver = 'postgres'`) backed by a `pg.Pool` initialized from `config.postgresUrl` (`DATABASE_URL`).
- `connection.ts` — Uses `AsyncLocalStorage<PoolClient>` to bind a checked-out `PoolClient` across nested `transaction()` calls (`BEGIN` / `COMMIT` / `ROLLBACK` at depth 1; `SAVEPOINT` / `RELEASE` / `ROLLBACK TO` at depth > 1). Unlike SQLite, concurrent top-level transactions run in parallel on separate pooled connections—no single-writer mutex needed!
- `error-mapper.ts` — Maps PostgreSQL SQLSTATE codes to `interfaces/errors.ts`:
  - `23505` → `UniqueConstraintError`
  - `23503` → `ForeignKeyConstraintError`
  - `23514` → `CheckConstraintError`
  - Custom trigger `P0001` → `ImmutabilityViolationError`
- `migrations/001_initial_schema.ts` — Port the SQLite DDL with these exact PostgreSQL type upgrades:

| SQLite Type | PostgreSQL Equivalent |
| :--- | :--- |
| `INTEGER` (monetary minor units) | `BIGINT` (parse with `Number(row.col)` or `pg.types.setTypeParser(20, ...)`) |
| `INTEGER` (booleans `0/1`) | `BOOLEAN` (`DEFAULT true` / `DEFAULT false`) |
| `TEXT` (ISO timestamps) | `TIMESTAMPTZ` |
| `TEXT` (`expense_date`) | `DATE` |
| `TEXT` (`snapshot_json`, `diffs_json`, `metadata_json`) | `JSONB` |
| Positional `?` placeholders | Numbered `$1, $2, ...` placeholders |
| SQLite `CREATE TRIGGER ... RAISE(ABORT, ...)` | PL/pgSQL `CREATE FUNCTION ... RAISE EXCEPTION` + `CREATE TRIGGER` |

### Step 3: Wire the Factory Hook
In `apps/api/src/database/factory.ts`, replace the `'postgres'` stub branch:

```ts
case 'postgres': {
  if (!config.postgresUrl) {
    throw new Error('DATABASE_URL is required when DB_DRIVER=postgres');
  }
  return new PostgresDatabaseProvider(config.postgresUrl);
}
```

### Step 4: Run the Exact Same Contract Test Suite
Run `apps/api/test/database.test.ts` against a test PostgreSQL database (`DB_DRIVER=postgres DATABASE_URL=...`) to verify 100% behavioral parity across migrations, ACID rollback, optimistic locking, append-only revisions, settlement immutability, FR-PAY-04 privacy checks, and idempotent seeding.

### Step 5: Switch Environment Variables
```env
DB_DRIVER=postgres
DATABASE_URL=postgresql://user:pass@host:5432/splitwiser?sslmode=require
```
Run `npm run db:migrate` and start the API—no application code changes required.

import type { DatabaseSync } from 'node:sqlite';
import type { SqliteMigration } from './types.js';

/**
 * Migration 001: Initial SplitWiser relational schema.
 *
 * Key PRD invariants enforced directly at the database layer:
 * - All monetary amounts stored as strict 64-bit INTEGER minor units (`typeof(col) = 'integer'`).
 * - Canonical lowercased, trimmed unique `users.email` (FR-AUTH-02).
 * - SHA-256 hashed `magic_links.token_hash` & `sessions.token_hash` (never raw tokens).
 * - `expenses.version` integer for optimistic concurrency checks (FR-SYNC-02).
 * - Append-only `expense_revisions` guarded by UPDATE/DELETE abort triggers (FR-HIST-01).
 * - `settlements` partial unique index on `(group_id, idempotency_key)` + immutability triggers (FR-SET-06).
 * - `payout_methods` partial unique index ensuring at most one preferred method per user (FR-PAY-01).
 */
export const migration001InitialSchema: SqliteMigration = {
  version: 1,
  name: '001_initial_schema',
  up(db: DatabaseSync): void {
    db.exec(`
      -- 1. Users (Email-bound identity: INVITED -> ACTIVE)
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE
          CHECK (email = lower(trim(email)) AND length(email) > 0),
        display_name TEXT NOT NULL
          CHECK (length(trim(display_name)) > 0),
        status TEXT NOT NULL
          CHECK (status IN ('INVITED', 'ACTIVE')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX idx_users_email_lower ON users (lower(email));

      -- 2. Groups (Groups-only architecture per FR-GRP-01)
      CREATE TABLE groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL
          CHECK (length(trim(name)) BETWEEN 1 AND 80),
        default_currency TEXT NOT NULL
          CHECK (length(default_currency) = 3),
        simplify_debts INTEGER NOT NULL DEFAULT 1
          CHECK (simplify_debts IN (0, 1)),
        is_archived INTEGER NOT NULL DEFAULT 0
          CHECK (is_archived IN (0, 1)),
        created_by TEXT NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX idx_groups_updated_at ON groups (updated_at DESC);

      -- 3. Group Memberships (soft departure via left_at preserves audit names per FR-GRP-04)
      CREATE TABLE group_members (
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id),
        joined_at TEXT NOT NULL,
        left_at TEXT NULL,
        PRIMARY KEY (group_id, user_id)
      );

      CREATE INDEX idx_group_members_user_active
        ON group_members (user_id, group_id)
        WHERE left_at IS NULL;

      CREATE INDEX idx_group_members_group_active
        ON group_members (group_id, user_id)
        WHERE left_at IS NULL;

      -- 4. Magic Links (SHA-256 hashed, single-use, time-limited per FR-AUTH-01 & FR-AUTH-06)
      CREATE TABLE magic_links (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        email TEXT NOT NULL
          CHECK (email = lower(trim(email)) AND length(email) > 0),
        purpose TEXT NOT NULL
          CHECK (purpose IN ('LOGIN', 'INVITE')),
        group_id TEXT NULL REFERENCES groups(id) ON DELETE SET NULL,
        expires_at TEXT NOT NULL,
        used_at TEXT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX idx_magic_links_email_created
        ON magic_links (email, created_at DESC);

      CREATE INDEX idx_magic_links_expires
        ON magic_links (expires_at);

      -- 5. Sessions (SHA-256 hashed tokens)
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX idx_sessions_user_id ON sessions (user_id);
      CREATE INDEX idx_sessions_expires_at ON sessions (expires_at);

      -- 6. Expenses (64-bit integer minor units + optimistic concurrency version)
      CREATE TABLE expenses (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        title TEXT NOT NULL
          CHECK (length(trim(title)) BETWEEN 1 AND 120),
        total_amount INTEGER NOT NULL
          CHECK (typeof(total_amount) = 'integer' AND total_amount > 0),
        currency_code TEXT NOT NULL
          CHECK (length(currency_code) = 3),
        expense_date TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT ''
          CHECK (length(notes) <= 500),
        split_mode TEXT NOT NULL
          CHECK (split_mode IN ('EQUAL', 'EXACT', 'PERCENTAGE', 'SHARES')),
        version INTEGER NOT NULL DEFAULT 1
          CHECK (typeof(version) = 'integer' AND version >= 1),
        is_deleted INTEGER NOT NULL DEFAULT 0
          CHECK (is_deleted IN (0, 1)),
        created_by TEXT NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX idx_expenses_group_created
        ON expenses (group_id, created_at DESC);

      CREATE INDEX idx_expenses_group_date
        ON expenses (group_id, expense_date DESC, created_at DESC);

      CREATE INDEX idx_expenses_group_active
        ON expenses (group_id, is_deleted);

      -- 7. Expense Payers (Multi-payer minor units > 0)
      CREATE TABLE expense_payers (
        expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id),
        amount_paid INTEGER NOT NULL
          CHECK (typeof(amount_paid) = 'integer' AND amount_paid > 0),
        PRIMARY KEY (expense_id, user_id)
      );

      CREATE INDEX idx_expense_payers_user ON expense_payers (user_id);

      -- 8. Expense Splits (Persisted computed integer minor units >= 0)
      CREATE TABLE expense_splits (
        expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id),
        amount_owed INTEGER NOT NULL
          CHECK (typeof(amount_owed) = 'integer' AND amount_owed >= 0),
        input_value INTEGER NULL
          CHECK (input_value IS NULL OR typeof(input_value) = 'integer'),
        PRIMARY KEY (expense_id, user_id)
      );

      CREATE INDEX idx_expense_splits_user ON expense_splits (user_id);

      -- 9. Expense Revisions (Append-only immutable audit log per FR-HIST-01)
      CREATE TABLE expense_revisions (
        id TEXT PRIMARY KEY,
        expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE RESTRICT,
        revision_number INTEGER NOT NULL
          CHECK (typeof(revision_number) = 'integer' AND revision_number >= 1),
        event_type TEXT NOT NULL
          CHECK (event_type IN ('CREATED', 'UPDATED', 'DELETED', 'RESTORED')),
        actor_user_id TEXT NOT NULL REFERENCES users(id),
        timestamp TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        diffs_json TEXT NOT NULL,
        UNIQUE (expense_id, revision_number)
      );

      CREATE INDEX idx_expense_revisions_expense_rev
        ON expense_revisions (expense_id, revision_number ASC);

      CREATE TRIGGER trg_expense_revisions_no_update
        BEFORE UPDATE ON expense_revisions
      BEGIN
        SELECT RAISE(ABORT, 'expense_revisions is append-only');
      END;

      CREATE TRIGGER trg_expense_revisions_no_delete
        BEFORE DELETE ON expense_revisions
      BEGIN
        SELECT RAISE(ABORT, 'expense_revisions is append-only');
      END;

      -- 10. Settlements (Two-sided confirmation, idempotent creation, immutable once resolved)
      CREATE TABLE settlements (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE RESTRICT,
        from_user_id TEXT NOT NULL REFERENCES users(id),
        to_user_id TEXT NOT NULL REFERENCES users(id),
        initiated_by TEXT NOT NULL REFERENCES users(id),
        amount INTEGER NOT NULL
          CHECK (typeof(amount) = 'integer' AND amount > 0),
        currency_code TEXT NOT NULL
          CHECK (length(currency_code) = 3),
        payment_method TEXT NOT NULL
          CHECK (payment_method IN ('CASH', 'BANK_TRANSFER')),
        payout_method_label TEXT NULL,
        note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'PENDING_CONFIRMATION'
          CHECK (status IN ('PENDING_CONFIRMATION', 'CONFIRMED', 'REJECTED', 'CANCELLED')),
        rejection_note TEXT NULL,
        idempotency_key TEXT NULL,
        created_at TEXT NOT NULL,
        resolved_at TEXT NULL,
        resolved_by TEXT NULL REFERENCES users(id),
        CHECK (from_user_id <> to_user_id),
        CHECK (initiated_by = from_user_id OR initiated_by = to_user_id)
      );

      CREATE UNIQUE INDEX idx_settlements_group_idempotency
        ON settlements (group_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL;

      CREATE INDEX idx_settlements_group_created
        ON settlements (group_id, created_at DESC);

      CREATE INDEX idx_settlements_group_status
        ON settlements (group_id, status);

      CREATE INDEX idx_settlements_pending_pair
        ON settlements (group_id, from_user_id, to_user_id, currency_code)
        WHERE status = 'PENDING_CONFIRMATION';

      CREATE TRIGGER trg_settlements_immutable_after_resolution
        BEFORE UPDATE ON settlements
        WHEN OLD.status <> 'PENDING_CONFIRMATION'
      BEGIN
        SELECT RAISE(ABORT, 'Resolved settlements are immutable');
      END;

      CREATE TRIGGER trg_settlements_no_delete
        BEFORE DELETE ON settlements
      BEGIN
        SELECT RAISE(ABORT, 'Settlements cannot be deleted');
      END;

      -- 11. Payout Methods (Receive-only directory scoped by shared active group per FR-PAY)
      CREATE TABLE payout_methods (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        method_type TEXT NOT NULL
          CHECK (method_type IN (
            'BANK_IBAN',
            'VENMO',
            'GCASH',
            'EASYPAISA',
            'PAYPAL',
            'WISE',
            'UPI',
            'ZELLE',
            'OTHER_WALLET'
          )),
        account_holder_name TEXT NOT NULL
          CHECK (length(trim(account_holder_name)) > 0),
        account_identifier TEXT NOT NULL
          CHECK (length(trim(account_identifier)) > 0),
        institution_name TEXT NULL,
        label TEXT NULL,
        notes TEXT NULL,
        is_preferred INTEGER NOT NULL DEFAULT 0
          CHECK (is_preferred IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX idx_payout_methods_user
        ON payout_methods (user_id, is_preferred DESC, created_at ASC);

      CREATE UNIQUE INDEX idx_payout_methods_one_preferred_per_user
        ON payout_methods (user_id)
        WHERE is_preferred = 1;

      -- 12. Group Activity Feed (Chronological audit log per FR-HIST-04)
      CREATE TABLE group_activities (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        event_type TEXT NOT NULL
          CHECK (event_type IN (
            'EXPENSE_CREATED',
            'EXPENSE_UPDATED',
            'EXPENSE_DELETED',
            'EXPENSE_RESTORED',
            'SETTLEMENT_REQUESTED',
            'SETTLEMENT_CONFIRMED',
            'SETTLEMENT_REJECTED',
            'SETTLEMENT_CANCELLED',
            'MEMBER_ADDED',
            'MEMBER_JOINED',
            'MEMBER_REMOVED',
            'GROUP_CREATED',
            'GROUP_UPDATED',
            'GROUP_ARCHIVED',
            'GROUP_UNARCHIVED'
          )),
        actor_user_id TEXT NOT NULL REFERENCES users(id),
        subject_expense_id TEXT NULL REFERENCES expenses(id) ON DELETE SET NULL,
        subject_settlement_id TEXT NULL REFERENCES settlements(id) ON DELETE SET NULL,
        summary TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE INDEX idx_group_activities_group_created
        ON group_activities (group_id, created_at DESC);
    `);
  },
};

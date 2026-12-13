import type { DatabaseSync } from 'node:sqlite';
import type { SqliteMigration } from './types.js';

/**
 * Migration 003: Consent-based Group Membership Invitations.
 *
 * Prevents unauthorized payout disclosure by gating group membership for existing
 * users behind an explicit `'PENDING' -> 'ACCEPTED'` invitation consent workflow:
 * - Adds `invite_status` (`'PENDING' | 'ACCEPTED'`, defaulting to `'ACCEPTED'` for
 *   all existing rows) and `invited_by` to `group_members`.
 * - Adds partial index `idx_group_members_user_invite_status`.
 * - Rebuilds `group_activities` (preserving all rows and indexes) to expand the
 *   `event_type` CHECK constraint to include `'MEMBER_INVITE_ACCEPTED'` and
 *   `'MEMBER_INVITE_DECLINED'`.
 */
export const migration003GroupMemberInvites: SqliteMigration = {
  version: 3,
  name: '003_group_member_invites',
  up(db: DatabaseSync): void {
    db.exec(`
      -- 1. Add consent columns to group_members (existing rows default to ACCEPTED)
      ALTER TABLE group_members
        ADD COLUMN invite_status TEXT NOT NULL DEFAULT 'ACCEPTED'
        CHECK (invite_status IN ('PENDING', 'ACCEPTED'));

      ALTER TABLE group_members
        ADD COLUMN invited_by TEXT NULL REFERENCES users(id);

      CREATE INDEX idx_group_members_user_invite_status
        ON group_members (user_id, invite_status)
        WHERE left_at IS NULL;

      -- 2. Rebuild group_activities to expand event_type CHECK constraint while preserving rows
      CREATE TABLE group_activities_new (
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
            'MEMBER_INVITE_ACCEPTED',
            'MEMBER_INVITE_DECLINED',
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

      INSERT INTO group_activities_new (
        id, group_id, event_type, actor_user_id,
        subject_expense_id, subject_settlement_id,
        summary, metadata_json, created_at
      )
      SELECT
        id, group_id, event_type, actor_user_id,
        subject_expense_id, subject_settlement_id,
        summary, metadata_json, created_at
      FROM group_activities;

      DROP TABLE group_activities;

      ALTER TABLE group_activities_new RENAME TO group_activities;

      CREATE INDEX idx_group_activities_group_created
        ON group_activities (group_id, created_at DESC);
    `);
  },
};

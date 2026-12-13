import type { DatabaseSync } from 'node:sqlite';
import type { SqliteMigration } from './types.js';

/**
 * Migration 002: Email + Password authentication with mandatory email verification
 * and password reset tokens.
 *
 * Upgrades existing SQLite databases cleanly without modifying Migration 001:
 * - Adds `password_hash` and `email_verified_at` columns to `users`.
 * - Backfills `email_verified_at = created_at` for existing `ACTIVE` users.
 * - Rebuilds `magic_links` (preserving all existing rows) to expand the `purpose`
 *   CHECK constraint to allow `'EMAIL_VERIFICATION'` and `'PASSWORD_RESET'`,
 *   and recreates its indexes.
 */
export const migration002PasswordAuth: SqliteMigration = {
  version: 2,
  name: '002_password_auth',
  up(db: DatabaseSync): void {
    db.exec(`
      -- 1. Add password & verification columns to users
      ALTER TABLE users ADD COLUMN password_hash TEXT NULL;
      ALTER TABLE users ADD COLUMN email_verified_at TEXT NULL;

      -- 2. Backfill existing ACTIVE users as verified at their creation timestamp
      UPDATE users
      SET email_verified_at = created_at
      WHERE status = 'ACTIVE' AND email_verified_at IS NULL;

      -- 3. Rebuild magic_links to expand purpose CHECK constraint while preserving rows
      CREATE TABLE magic_links_new (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        email TEXT NOT NULL
          CHECK (email = lower(trim(email)) AND length(email) > 0),
        purpose TEXT NOT NULL
          CHECK (purpose IN ('LOGIN', 'INVITE', 'EMAIL_VERIFICATION', 'PASSWORD_RESET')),
        group_id TEXT NULL REFERENCES groups(id) ON DELETE SET NULL,
        expires_at TEXT NOT NULL,
        used_at TEXT NULL,
        created_at TEXT NOT NULL
      );

      INSERT INTO magic_links_new (
        id, token_hash, email, purpose, group_id, expires_at, used_at, created_at
      )
      SELECT
        id, token_hash, email, purpose, group_id, expires_at, used_at, created_at
      FROM magic_links;

      DROP TABLE magic_links;

      ALTER TABLE magic_links_new RENAME TO magic_links;

      CREATE INDEX idx_magic_links_email_created
        ON magic_links (email, created_at DESC);

      CREATE INDEX idx_magic_links_expires
        ON magic_links (expires_at);
    `);
  },
};

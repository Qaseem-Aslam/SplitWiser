import type { DatabaseSync } from 'node:sqlite';
import { migration001InitialSchema } from './001_initial_schema.js';
import { migration002PasswordAuth } from './002_password_auth.js';
import { migration003GroupMemberInvites } from './003_group_member_invites.js';
import type { SqliteMigration } from './types.js';

export const SQLITE_MIGRATIONS: readonly SqliteMigration[] = [
  migration001InitialSchema,
  migration002PasswordAuth,
  migration003GroupMemberInvites,
];

interface AppliedMigrationRow {
  version: number;
}

/**
 * Applies all pending SQLite migrations idempotently inside transactions,
 * recording each applied version in `_schema_migrations`.
 */
export function runSqliteMigrations(db: DatabaseSync): number[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS _schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db
    .prepare('SELECT version FROM _schema_migrations ORDER BY version ASC')
    .all() as unknown as AppliedMigrationRow[];

  const appliedVersions = new Set<number>(appliedRows.map((row) => Number(row.version)));
  const newlyApplied: number[] = [];

  for (const migration of SQLITE_MIGRATIONS) {
    if (appliedVersions.has(migration.version)) {
      continue;
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      migration.up(db);
      db.prepare(
        'INSERT INTO _schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
      ).run(migration.version, migration.name, new Date().toISOString());
      db.exec('COMMIT');
      newlyApplied.push(migration.version);
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure
      }
      throw err;
    }
  }

  return newlyApplied;
}

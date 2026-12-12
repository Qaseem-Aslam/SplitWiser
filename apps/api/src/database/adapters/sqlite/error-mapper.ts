import {
  CheckConstraintError,
  DatabaseError,
  ForeignKeyConstraintError,
  ImmutabilityViolationError,
  UniqueConstraintError,
} from '../../interfaces/errors.js';

interface SqliteNativeError {
  code?: string;
  errcode?: number;
  errstr?: string;
  message?: string;
}

export function isSqliteNativeError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const candidate = err as { code?: unknown; errcode?: unknown };
  return candidate.code === 'ERR_SQLITE_ERROR' || typeof candidate.errcode === 'number';
}

/**
 * Translates raw `node:sqlite` errors into database-agnostic domain persistence errors.
 */
export function mapSqliteError(err: unknown): never {
  if (err instanceof DatabaseError) {
    throw err;
  }

  const sqliteErr = err as SqliteNativeError | null | undefined;
  const message = sqliteErr?.message ?? String(err);

  if (
    message.includes('expense_revisions is append-only') ||
    message.includes('Resolved settlements are immutable') ||
    message.includes('Settlements cannot be deleted')
  ) {
    throw new ImmutabilityViolationError(message, err);
  }

  if (message.includes('UNIQUE constraint failed') || message.includes('PRIMARY KEY constraint failed')) {
    const match = /UNIQUE constraint failed:\s*(.+)$/i.exec(message);
    const constraint = match?.[1]?.trim();
    throw new UniqueConstraintError(message, constraint, err);
  }

  if (message.includes('FOREIGN KEY constraint failed')) {
    throw new ForeignKeyConstraintError(message, err);
  }

  if (message.includes('CHECK constraint failed')) {
    throw new CheckConstraintError(message, err);
  }

  throw new DatabaseError(message, sqliteErr?.code ?? 'SQLITE_ERROR', err);
}

/**
 * Helper to execute a synchronous SQLite block and map any native error cleanly.
 */
export function withSqliteErrorMapping<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    mapSqliteError(err);
  }
}

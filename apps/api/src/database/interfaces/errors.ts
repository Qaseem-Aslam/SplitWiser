/**
 * Database-agnostic persistence errors.
 * Adapters translate driver-specific error codes (SQLite, PostgreSQL, etc.)
 * into these classes so NestJS services never depend on SQL dialect specifics.
 */
export class DatabaseError extends Error {
  readonly code: string;
  override readonly cause?: unknown;

  constructor(message: string, code = 'DATABASE_ERROR', cause?: unknown) {
    super(message);
    this.name = 'DatabaseError';
    this.code = code;
    this.cause = cause;
  }
}

export class UniqueConstraintError extends DatabaseError {
  readonly constraint?: string;

  constructor(message: string, constraint?: string, cause?: unknown) {
    super(message, 'UNIQUE_CONSTRAINT_VIOLATION', cause);
    this.name = 'UniqueConstraintError';
    this.constraint = constraint;
  }
}

export class ForeignKeyConstraintError extends DatabaseError {
  constructor(message: string, cause?: unknown) {
    super(message, 'FOREIGN_KEY_VIOLATION', cause);
    this.name = 'ForeignKeyConstraintError';
  }
}

export class CheckConstraintError extends DatabaseError {
  constructor(message: string, cause?: unknown) {
    super(message, 'CHECK_CONSTRAINT_VIOLATION', cause);
    this.name = 'CheckConstraintError';
  }
}

export class ImmutabilityViolationError extends DatabaseError {
  constructor(message: string, cause?: unknown) {
    super(message, 'IMMUTABILITY_VIOLATION', cause);
    this.name = 'ImmutabilityViolationError';
  }
}

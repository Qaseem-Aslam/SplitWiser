import { AsyncLocalStorage } from 'node:async_hooks';
import type { DatabaseSync } from 'node:sqlite';
import { isSqliteNativeError, mapSqliteError } from './error-mapper.js';

interface TxStore {
  depth: number;
}

/**
 * Manages serialized ACID transactions and nested savepoints over a single
 * Node 22 `node:sqlite` (`DatabaseSync`) connection.
 *
 * Why serialization is critical:
 * `DatabaseSync` executes statements on a single SQLite connection. When NestJS
 * handles concurrent async HTTP requests calling `db.transaction(async (repos) => ...)`,
 * overlapping `BEGIN IMMEDIATE` calls on the same connection would fail with
 * `cannot start a transaction within a transaction`, and interleaved non-tx queries
 * could observe uncommitted writes.
 *
 * This manager uses:
 * 1. A promise mutex queue (`txQueue`) to serialize top-level transactions.
 * 2. `AsyncLocalStorage` (`txContext`) so re-entrant/nested `transaction()` calls
 *    within the same async call tree transparently use SQLite `SAVEPOINT`s without deadlocking.
 * 3. `runInConnection()` so standalone reads/writes outside a transaction wait if
 *    another request currently owns an open transaction (preventing dirty reads).
 */
export class SqliteConnectionManager {
  private readonly txContext = new AsyncLocalStorage<TxStore>();
  private txQueue: Promise<void> = Promise.resolve();
  private activeTransaction = false;
  private savepointSeq = 0;

  constructor(readonly db: DatabaseSync) {}

  /**
   * Executes a synchronous DB operation safely on the connection.
   * - If called inside the currently active transaction's async context, runs immediately.
   * - If no transaction is open, runs immediately with zero queueing overhead.
   * - If another async context owns an active transaction, waits until it finishes.
   */
  async runInConnection<T>(fn: () => T): Promise<T> {
    if (this.txContext.getStore() !== undefined) {
      return this.executeMapped(fn);
    }

    while (this.activeTransaction) {
      await this.txQueue;
    }

    return this.executeMapped(fn);
  }

  /**
   * Executes an async or sync callback inside an ACID transaction.
   * - Top-level calls serialize through `txQueue` and use `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`.
   * - Nested calls within the same async context use `SAVEPOINT` / `RELEASE` / `ROLLBACK TO`.
   */
  async runTransaction<T>(fn: () => T | Promise<T>): Promise<T> {
    const current = this.txContext.getStore();

    if (current !== undefined) {
      const nextDepth = current.depth + 1;
      const spName = `sp_${nextDepth}_${++this.savepointSeq}`;
      this.executeMapped(() => this.db.exec(`SAVEPOINT ${spName}`));

      try {
        const result = await this.txContext.run({ depth: nextDepth }, fn);
        this.executeMapped(() => this.db.exec(`RELEASE SAVEPOINT ${spName}`));
        return result;
      } catch (err) {
        try {
          this.db.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
          this.db.exec(`RELEASE SAVEPOINT ${spName}`);
        } catch {
          // Ignore rollback cleanup failure if connection already rolled back
        }
        if (isSqliteNativeError(err)) {
          mapSqliteError(err);
        }
        throw err;
      }
    }

    let releaseLock!: () => void;
    const nextLock = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const prevLock = this.txQueue;
    this.txQueue = prevLock.then(
      () => nextLock,
      () => nextLock,
    );

    await prevLock;
    this.activeTransaction = true;

    try {
      this.executeMapped(() => this.db.exec('BEGIN IMMEDIATE'));

      try {
        const result = await this.txContext.run({ depth: 1 }, fn);
        this.executeMapped(() => this.db.exec('COMMIT'));
        return result;
      } catch (err) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // Ignore if SQLite already rolled back (e.g., constraint/conflict)
        }
        if (isSqliteNativeError(err)) {
          mapSqliteError(err);
        }
        throw err;
      }
    } finally {
      this.activeTransaction = false;
      releaseLock();
    }
  }

  private executeMapped<T>(fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      mapSqliteError(err);
    }
  }
}

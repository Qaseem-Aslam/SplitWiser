import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  IDatabaseProvider,
  IRepositories,
} from '../../interfaces/repositories.js';
import { SqliteConnectionManager } from './connection.js';
import { runSqliteMigrations } from './migrations/index.js';
import { createSqliteRepositories } from './repositories/index.js';

/**
 * SQLite implementation of `IDatabaseProvider` backed by Node 22's built-in `node:sqlite`.
 * Runs out of the box on Windows/macOS/Linux with zero native C++ build dependencies.
 */
export class SqliteDatabaseProvider implements IDatabaseProvider {
  readonly driver = 'sqlite' as const;
  readonly repos: IRepositories;

  private readonly db: DatabaseSync;
  private readonly conn: SqliteConnectionManager;
  private closed = false;

  constructor(private readonly sqlitePath: string) {
    if (sqlitePath !== ':memory:') {
      mkdirSync(dirname(sqlitePath), { recursive: true });
    }

    this.db = new DatabaseSync(sqlitePath, {
      enableForeignKeyConstraints: true,
    });

    // Enforce WAL mode (file-backed DBs), foreign keys, and busy timeout
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA synchronous = NORMAL;');

    this.conn = new SqliteConnectionManager(this.db);
    this.repos = createSqliteRepositories(this.conn);
  }

  async transaction<T>(fn: (repos: IRepositories) => T | Promise<T>): Promise<T> {
    return this.conn.runTransaction(() => fn(this.repos));
  }

  async migrate(): Promise<void> {
    await this.conn.runInConnection(() => {
      runSqliteMigrations(this.db);
    });
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.db.close();
  }

  async healthCheck(): Promise<boolean> {
    if (this.closed) {
      return false;
    }
    try {
      const row = await this.conn.runInConnection(() =>
        this.db.prepare('SELECT 1 AS ok').get() as unknown as { ok: number } | undefined,
      );
      return Number(row?.ok) === 1;
    } catch {
      return false;
    }
  }
}

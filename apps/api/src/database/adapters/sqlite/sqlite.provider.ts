import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type {
  IDatabaseProvider,
  IRepositories,
} from '../../interfaces/repositories.js';
import { SqliteConnectionManager } from './connection.js';
import { runSqliteMigrations } from './migrations/index.js';
import { createSqliteRepositories } from './repositories/index.js';

const MIN_NODE_MAJOR = 22;
const MIN_NODE_MINOR = 13;
const MIN_NODE_PATCH = 0;

export function assertSupportedNodeVersion(
  nodeVersion: string = process.versions.node,
): void {
  const normalized = String(nodeVersion).replace(/^v/, '');
  const [majorStr = '0', minorStr = '0', patchStr = '0'] = normalized.split('.');
  const major = Number.parseInt(majorStr, 10);
  const minor = Number.parseInt(minorStr, 10);
  const patch = Number.parseInt(patchStr, 10);

  const isSupported =
    major > MIN_NODE_MAJOR ||
    (major === MIN_NODE_MAJOR &&
      (minor > MIN_NODE_MINOR ||
        (minor === MIN_NODE_MINOR && patch >= MIN_NODE_PATCH)));

  if (!isSupported) {
    throw new Error(
      `SplitWiser requires Node.js >=22.13.0 (built-in node:sqlite). Detected Node.js v${normalized}. Please upgrade Node.js to 22.13.0 or newer.`,
    );
  }
}

type DatabaseSyncConstructor = new (
  ...args: ConstructorParameters<typeof DatabaseSync>
) => DatabaseSync;

function loadDatabaseSync(): DatabaseSyncConstructor {
  assertSupportedNodeVersion();

  try {
    const require = createRequire(import.meta.url);
    const sqlite = require('node:sqlite') as {
      DatabaseSync?: DatabaseSyncConstructor;
    };
    if (typeof sqlite.DatabaseSync !== 'function') {
      throw new Error('node:sqlite did not export DatabaseSync');
    }
    return sqlite.DatabaseSync;
  } catch (err) {
    const normalized = String(process.versions.node).replace(/^v/, '');
    throw new Error(
      `SplitWiser requires Node.js >=22.13.0 (built-in node:sqlite). Detected Node.js v${normalized}. Please upgrade Node.js to 22.13.0 or newer.`,
      { cause: err },
    );
  }
}

/**
 * SQLite implementation of `IDatabaseProvider` backed by Node.js >=22.13.0's built-in `node:sqlite`.
 * Runs out of the box on Windows/macOS/Linux with zero native C++ build dependencies.
 */
export class SqliteDatabaseProvider implements IDatabaseProvider {
  readonly driver = 'sqlite' as const;
  readonly repos: IRepositories;

  private readonly db: DatabaseSync;
  private readonly conn: SqliteConnectionManager;
  private closed = false;

  constructor(private readonly sqlitePath: string) {
    const DatabaseSyncCtor = loadDatabaseSync();

    if (sqlitePath !== ':memory:') {
      mkdirSync(dirname(sqlitePath), { recursive: true });
    }

    this.db = new DatabaseSyncCtor(sqlitePath, {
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

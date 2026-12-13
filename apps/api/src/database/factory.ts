import { resolve } from 'node:path';
import { SqliteDatabaseProvider } from './adapters/sqlite/sqlite.provider.js';
import type {
  DatabaseConfig,
  DatabaseDriver,
  IDatabaseProvider,
} from './interfaces/repositories.js';

const DEFAULT_SQLITE_PATH = './data/splitwiser.db';
const VERCEL_DEFAULT_SQLITE_PATH = '/tmp/splitwiser.db';

/**
 * Resolves database configuration from environment variables with optional programmatic overrides.
 *
 * Environment variables:
 * - `DB_DRIVER`: `'sqlite'` (default) | `'postgres'`
 * - `DB_PATH`: SQLite database file path (default: `./data/splitwiser.db`, or `:memory:`)
 * - `DATABASE_URL`: PostgreSQL connection string (used when `DB_DRIVER=postgres`)
 */
export function resolveDatabaseConfig(
  overrides: Partial<DatabaseConfig> = {},
): DatabaseConfig {
  const rawDriver = (overrides.driver ?? process.env.DB_DRIVER ?? 'sqlite')
    .trim()
    .toLowerCase();

  if (rawDriver !== 'sqlite' && rawDriver !== 'postgres') {
    throw new Error(
      `Unsupported DB_DRIVER "${rawDriver}". Expected "sqlite" or "postgres".`,
    );
  }

  const defaultSqlitePath =
    process.env.VERCEL === '1' ? VERCEL_DEFAULT_SQLITE_PATH : DEFAULT_SQLITE_PATH;
  const rawSqlitePath = overrides.sqlitePath ?? process.env.DB_PATH ?? defaultSqlitePath;
  const sqlitePath =
    rawSqlitePath === ':memory:' ? ':memory:' : resolve(process.cwd(), rawSqlitePath);

  return {
    driver: rawDriver as DatabaseDriver,
    sqlitePath,
    postgresUrl: overrides.postgresUrl ?? process.env.DATABASE_URL,
    autoMigrate: overrides.autoMigrate ?? true,
  };
}

/**
 * Factory creating the configured `IDatabaseProvider` adapter.
 *
 * All NestJS services consume `IDatabaseProvider` via DI (`DATABASE_PROVIDER`),
 * so migrating from SQLite to PostgreSQL requires adding `adapters/postgres/`
 * and wiring it in the `'postgres'` branch below — zero service changes.
 */
export function createDatabaseProvider(
  configOverrides: Partial<DatabaseConfig> = {},
): IDatabaseProvider {
  const config = resolveDatabaseConfig(configOverrides);

  switch (config.driver) {
    case 'sqlite': {
      return new SqliteDatabaseProvider(config.sqlitePath);
    }

    case 'postgres': {
      // Plug-in hook for PostgreSQL adapter:
      // 1. Add `pg` (or `postgres`) driver dependency to apps/api/package.json.
      // 2. Implement `PostgresDatabaseProvider` under `apps/api/src/database/adapters/postgres/`
      //    conforming strictly to `IDatabaseProvider` & `IRepositories`.
      // 3. Return `new PostgresDatabaseProvider(config.postgresUrl)` here.
      // See docs/DATABASE_ARCHITECTURE.md for the exact migration guide.
      throw new Error(
        [
          'PostgreSQL adapter is not yet installed in this MVP build (DB_DRIVER=postgres).',
          'To enable PostgreSQL:',
          '  1. Implement `PostgresDatabaseProvider` under `apps/api/src/database/adapters/postgres/` matching `IDatabaseProvider`.',
          '  2. Wire it in `apps/api/src/database/factory.ts` using `DATABASE_URL`.',
          '  3. See `docs/DATABASE_ARCHITECTURE.md` for the full schema & repository parity guide.',
          'For local development and MVP deployment, set DB_DRIVER=sqlite (default).',
        ].join('\n'),
      );
    }

    default: {
      const exhaustive: never = config.driver;
      throw new Error(`Unsupported database driver: ${String(exhaustive)}`);
    }
  }
}

import { createDatabaseProvider, resolveDatabaseConfig } from './factory.js';

async function main(): Promise<void> {
  const config = resolveDatabaseConfig();
  const db = createDatabaseProvider(config);

  try {
    await db.migrate();
    const healthy = await db.healthCheck();
    if (!healthy) {
      throw new Error('Database health check failed after migration.');
    }
    console.log(
      `[db:migrate] Migrations complete (driver=${db.driver}, target=${config.driver === 'sqlite' ? config.sqlitePath : 'postgres'})`,
    );
  } finally {
    await db.close();
  }
}

main().catch((err: unknown) => {
  console.error('[db:migrate] Failed:', err);
  process.exitCode = 1;
});

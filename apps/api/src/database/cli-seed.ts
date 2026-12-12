import { createDatabaseProvider, resolveDatabaseConfig } from './factory.js';
import { seedDemoData } from './seed.js';

async function main(): Promise<void> {
  const config = resolveDatabaseConfig();
  const db = createDatabaseProvider(config);

  try {
    await db.migrate();
    const result = await seedDemoData(db);
    if (result.alreadySeeded) {
      console.log('[db:seed] Demo data already seeded (idempotent no-op).');
    } else {
      console.log('[db:seed] Demo data seeded:', JSON.stringify(result));
    }
  } finally {
    await db.close();
  }
}

main().catch((err: unknown) => {
  console.error('[db:seed] Failed:', err);
  process.exitCode = 1;
});

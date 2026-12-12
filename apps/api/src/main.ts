import 'reflect-metadata';
import { createApp } from './app.factory.js';
import { DATABASE_PROVIDER, type IDatabaseProvider } from './database/index.js';

async function bootstrap(): Promise<void> {
  const port = Number(process.env.PORT ?? 3001);
  const seedDemo = process.env.SEED_DEMO !== 'false';

  const app = await createApp({ seedDemo });
  const db = app.get<IDatabaseProvider>(DATABASE_PROVIDER);

  await app.listen(port);

  console.log('');
  console.log('======================================================');
  console.log(`  SplitWiser NestJS API running on http://localhost:${port}/api`);
  console.log(`  Database driver : ${db.driver}`);
  console.log(`  Health check    : http://localhost:${port}/api/health`);
  if (process.env.NODE_ENV !== 'production') {
    console.log(`  Dev Email Inbox : http://localhost:${port}/api/dev/inbox`);
  }
  console.log('======================================================');
  console.log('');
}

bootstrap().catch((err) => {
  console.error('[SplitWiser API] Fatal startup error:', err);
  process.exit(1);
});

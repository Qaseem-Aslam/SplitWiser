import {
  Global,
  Inject,
  Module,
  type DynamicModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import { createDatabaseProvider, resolveDatabaseConfig } from './factory.js';
import type { DatabaseConfig, IDatabaseProvider } from './interfaces/repositories.js';
import { DATABASE_CONFIG, DATABASE_PROVIDER } from './tokens.js';

/**
 * Global NestJS module exposing `DATABASE_PROVIDER` (`IDatabaseProvider`).
 *
 * Usage in `AppModule`:
 * ```ts
 * @Module({
 *   imports: [DatabaseModule.forRoot()],
 * })
 * export class AppModule {}
 * ```
 *
 * Usage in any NestJS service:
 * ```ts
 * constructor(
 *   @Inject(DATABASE_PROVIDER) private readonly db: IDatabaseProvider,
 * ) {}
 * ```
 */
@Global()
@Module({})
export class DatabaseModule implements OnModuleDestroy {
  constructor(
    @Inject(DATABASE_PROVIDER)
    private readonly db: IDatabaseProvider,
  ) {}

  static forRoot(config?: Partial<DatabaseConfig>): DynamicModule {
    const resolvedConfig = resolveDatabaseConfig(config);

    return {
      module: DatabaseModule,
      global: true,
      providers: [
        {
          provide: DATABASE_CONFIG,
          useValue: resolvedConfig,
        },
        {
          provide: DATABASE_PROVIDER,
          useFactory: async (): Promise<IDatabaseProvider> => {
            const provider = createDatabaseProvider(resolvedConfig);
            if (resolvedConfig.autoMigrate !== false) {
              await provider.migrate();
            }
            return provider;
          },
        },
      ],
      exports: [DATABASE_PROVIDER, DATABASE_CONFIG],
    };
  }

  async onModuleDestroy(): Promise<void> {
    await this.db.close();
  }
}

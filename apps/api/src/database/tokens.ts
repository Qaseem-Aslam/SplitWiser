/**
 * NestJS Dependency Injection tokens for the database layer.
 * Feature modules inject `@Inject(DATABASE_PROVIDER) private readonly db: IDatabaseProvider`.
 */
export const DATABASE_PROVIDER = Symbol('DATABASE_PROVIDER');
export const DATABASE_CONFIG = Symbol('DATABASE_CONFIG');

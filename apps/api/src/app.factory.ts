import 'reflect-metadata';
import { type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module.js';
import { AllExceptionsFilter } from './common/all-exceptions.filter.js';
import { getWebOrigin } from './common/constants.js';
import {
  DATABASE_PROVIDER,
  seedDemoData,
  type DatabaseConfig,
  type IDatabaseProvider,
} from './database/index.js';

export interface CreateAppOptions {
  dbConfig?: Partial<DatabaseConfig>;
  seedDemo?: boolean;
  silent?: boolean;
}

export async function createApp(options: CreateAppOptions = {}): Promise<INestApplication> {
  const isSilent = options.silent ?? process.env.NODE_ENV === 'test';

  const app = await NestFactory.create(AppModule.register(options.dbConfig), {
    logger: isSilent ? false : ['error', 'warn', 'log'],
  });

  const httpAdapter = app.getHttpAdapter();
  const instance = httpAdapter.getInstance() as { set?: (setting: string, val: unknown) => void };
  if (typeof instance.set === 'function') {
    instance.set('trust proxy', 1);
  }

  app.use(cookieParser());
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const configuredOrigin = getWebOrigin();
  const allowedOrigins = new Set<string>([
    configuredOrigin,
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ]);

  for (const vercelHost of [
    process.env.VERCEL_URL,
    process.env.VERCEL_BRANCH_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ]) {
    if (vercelHost?.trim()) {
      const normalized = vercelHost.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
      allowedOrigins.add(`https://${normalized}`);
    }
  }

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    credentials: true,
  });

  app.setGlobalPrefix('api');
  app.useGlobalFilters(new AllExceptionsFilter());

  if (options.seedDemo) {
    const db = app.get<IDatabaseProvider>(DATABASE_PROVIDER);
    const seedResult = await seedDemoData(db);
    if (!isSilent && !seedResult.alreadySeeded) {
      console.log(
        `[SplitWiser API] Seeded demo ledger: ${seedResult.usersCreated} users, ${seedResult.groupsCreated} groups, ${seedResult.expensesCreated} expenses, ${seedResult.settlementsCreated} settlements.`,
      );
    }
  }

  return app;
}

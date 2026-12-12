import { Controller, Get, Inject } from '@nestjs/common';
import { CURATED_CURRENCIES } from '@splitwiser/shared';
import { DATABASE_PROVIDER, type IDatabaseProvider } from '../database/index.js';

@Controller()
export class SystemController {
  constructor(
    @Inject(DATABASE_PROVIDER)
    private readonly db: IDatabaseProvider,
  ) {}

  @Get('health')
  async getHealth() {
    const healthy = await this.db.healthCheck();
    return {
      status: healthy ? 'ok' : 'degraded',
      driver: this.db.driver,
      serverTime: new Date().toISOString(),
    };
  }

  @Get('currencies')
  getCurrencies() {
    return {
      currencies: CURATED_CURRENCIES,
    };
  }
}

import { Module, type DynamicModule } from '@nestjs/common';
import { AuthModule } from './auth/auth.module.js';
import { BalancesModule } from './balances/balances.module.js';
import { CommonModule } from './common/common.module.js';
import { DatabaseModule, type DatabaseConfig } from './database/index.js';
import { EmailModule } from './email/email.module.js';
import { ExpensesModule } from './expenses/expenses.module.js';
import { GroupsModule } from './groups/groups.module.js';
import { PayoutsModule } from './payouts/payouts.module.js';
import { SettlementsModule } from './settlements/settlements.module.js';

@Module({})
export class AppModule {
  static register(dbConfig?: Partial<DatabaseConfig>): DynamicModule {
    return {
      module: AppModule,
      imports: [
        DatabaseModule.forRoot(dbConfig),
        CommonModule,
        EmailModule,
        AuthModule,
        GroupsModule,
        ExpensesModule,
        BalancesModule,
        PayoutsModule,
        SettlementsModule,
      ],
    };
  }
}

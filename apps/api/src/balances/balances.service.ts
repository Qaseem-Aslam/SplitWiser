import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  computeGroupBalances,
  type CurrencyBalanceBreakdown,
  type Settlement,
  type User,
} from '@splitwiser/shared';
import { DATABASE_PROVIDER, type IDatabaseProvider } from '../database/index.js';
import { GroupsService } from '../groups/groups.service.js';

export interface GroupBalancesResponse {
  simplifyDebts: boolean;
  balances: CurrencyBalanceBreakdown[];
  pendingSettlements: Settlement[];
  serverTime: string;
}

@Injectable()
export class BalancesService {
  private readonly logger = new Logger(BalancesService.name);

  constructor(
    @Inject(DATABASE_PROVIDER)
    private readonly db: IDatabaseProvider,
    @Inject(GroupsService)
    private readonly groupsService: GroupsService,
  ) {}

  async getGroupBalances(actor: User, groupId: string): Promise<GroupBalancesResponse> {
    const group = await this.groupsService.requireActiveGroupMember(groupId, actor.id);

    const [expenses, settlements] = await Promise.all([
      this.db.repos.expenses.listByGroup(groupId, { includeDeleted: false }),
      this.db.repos.settlements.listByGroup(groupId),
    ]);

    const balances = computeGroupBalances({
      expenses,
      settlements,
      simplifyDebts: group.simplifyDebts,
    });

    for (const b of balances) {
      if (b.integrityError) {
        this.logger.warn(
          `Ledger integrity fault in group ${groupId} (${b.currencyCode}): ${b.integrityError}`,
        );
      }
    }

    const pendingSettlements = settlements.filter(
      (s) => s.status === 'PENDING_CONFIRMATION',
    );

    return {
      simplifyDebts: group.simplifyDebts,
      balances,
      pendingSettlements,
      serverTime: new Date().toISOString(),
    };
  }
}

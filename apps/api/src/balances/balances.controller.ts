import { Controller, Get, Inject, Param, UseGuards } from '@nestjs/common';
import type { User } from '@splitwiser/shared';
import { AuthGuard } from '../common/auth.guard.js';
import { CurrentUser } from '../common/current-user.decorator.js';
import { BalancesService } from './balances.service.js';

@Controller('groups/:groupId/balances')
@UseGuards(AuthGuard)
export class BalancesController {
  constructor(@Inject(BalancesService) private readonly balancesService: BalancesService) {}

  @Get()
  async getGroupBalances(
    @CurrentUser() user: User,
    @Param('groupId') groupId: string,
  ) {
    return this.balancesService.getGroupBalances(user, groupId);
  }
}

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { User } from '@splitwiser/shared';
import { AuthGuard } from '../common/auth.guard.js';
import { CurrentUser } from '../common/current-user.decorator.js';
import {
  PayoutsService,
  type CreatePayoutPayload,
  type UpdatePayoutPayload,
} from './payouts.service.js';

@Controller()
@UseGuards(AuthGuard)
export class PayoutsController {
  constructor(@Inject(PayoutsService) private readonly payoutsService: PayoutsService) {}

  @Get('payout-methods')
  async listMyPayoutMethods(@CurrentUser() user: User) {
    return this.payoutsService.listMyPayoutMethods(user.id);
  }

  @Post('payout-methods')
  @HttpCode(HttpStatus.CREATED)
  async createPayoutMethod(
    @CurrentUser() user: User,
    @Body() body: CreatePayoutPayload,
  ) {
    return this.payoutsService.createPayoutMethod(user, body ?? {});
  }

  @Patch('payout-methods/:id')
  async updatePayoutMethod(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() body: UpdatePayoutPayload,
  ) {
    return this.payoutsService.updatePayoutMethod(user, id, body ?? {});
  }

  @Delete('payout-methods/:id')
  async deletePayoutMethod(@CurrentUser() user: User, @Param('id') id: string) {
    return this.payoutsService.deletePayoutMethod(user, id);
  }

  @Get('users/:userId/payout-methods')
  async getPeerPayoutMethods(
    @CurrentUser() viewer: User,
    @Param('userId') targetUserId: string,
  ) {
    return this.payoutsService.getPeerPayoutMethods(viewer, targetUserId);
  }
}

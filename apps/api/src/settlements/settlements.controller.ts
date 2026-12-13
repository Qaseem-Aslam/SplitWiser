import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { User } from '@splitwiser/shared';
import type { Response } from 'express';
import { AuthGuard } from '../common/auth.guard.js';
import { CurrentUser } from '../common/current-user.decorator.js';
import {
  SettlementsService,
  type CreateSettlementPayload,
} from './settlements.service.js';

@Controller('groups/:groupId/settlements')
@UseGuards(AuthGuard)
export class SettlementsController {
  constructor(
    @Inject(SettlementsService)
    private readonly settlementsService: SettlementsService,
  ) {}

  @Post()
  async createSettlement(
    @CurrentUser() user: User,
    @Param('groupId') groupId: string,
    @Body() body: CreateSettlementPayload,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.settlementsService.createSettlement(user, groupId, body ?? {});
    res.status(result.idempotentReplay ? HttpStatus.OK : HttpStatus.CREATED);
    return {
      settlement: result.settlement,
      duplicatePendingWarning: result.duplicatePendingWarning,
      idempotentReplay: result.idempotentReplay,
    };
  }

  @Post(':settlementId/confirm')
  @HttpCode(HttpStatus.OK)
  async confirmSettlement(
    @CurrentUser() user: User,
    @Param('groupId') groupId: string,
    @Param('settlementId') settlementId: string,
  ) {
    return this.settlementsService.confirmSettlement(user, groupId, settlementId);
  }

  @Post(':settlementId/reject')
  @HttpCode(HttpStatus.OK)
  async rejectSettlement(
    @CurrentUser() user: User,
    @Param('groupId') groupId: string,
    @Param('settlementId') settlementId: string,
    @Body() body?: { rejectionNote?: unknown },
  ) {
    return this.settlementsService.rejectSettlement(
      user,
      groupId,
      settlementId,
      body?.rejectionNote,
    );
  }

  @Post(':settlementId/cancel')
  @HttpCode(HttpStatus.OK)
  async cancelSettlement(
    @CurrentUser() user: User,
    @Param('groupId') groupId: string,
    @Param('settlementId') settlementId: string,
  ) {
    return this.settlementsService.cancelSettlement(user, groupId, settlementId);
  }
}

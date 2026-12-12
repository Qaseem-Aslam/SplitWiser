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
  Query,
  UseGuards,
} from '@nestjs/common';
import type { User } from '@splitwiser/shared';
import { AuthGuard } from '../common/auth.guard.js';
import { CurrentUser } from '../common/current-user.decorator.js';
import { ExpensesService, type ExpenseWritePayload } from './expenses.service.js';

@Controller('groups/:groupId/expenses')
@UseGuards(AuthGuard)
export class ExpensesController {
  constructor(@Inject(ExpensesService) private readonly expensesService: ExpensesService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async createExpense(
    @CurrentUser() user: User,
    @Param('groupId') groupId: string,
    @Body() body: ExpenseWritePayload,
  ) {
    return this.expensesService.createExpense(user, groupId, body ?? {});
  }

  @Get(':expenseId')
  async getExpenseDetail(
    @CurrentUser() user: User,
    @Param('groupId') groupId: string,
    @Param('expenseId') expenseId: string,
  ) {
    return this.expensesService.getExpenseDetail(user, groupId, expenseId);
  }

  @Patch(':expenseId')
  async updateExpense(
    @CurrentUser() user: User,
    @Param('groupId') groupId: string,
    @Param('expenseId') expenseId: string,
    @Body() body: ExpenseWritePayload,
  ) {
    return this.expensesService.updateExpense(user, groupId, expenseId, body ?? {});
  }

  @Delete(':expenseId')
  async softDeleteExpense(
    @CurrentUser() user: User,
    @Param('groupId') groupId: string,
    @Param('expenseId') expenseId: string,
    @Body() body?: { expectedVersion?: unknown },
    @Query('expectedVersion') queryExpectedVersion?: string,
  ) {
    const expectedVersion =
      body?.expectedVersion !== undefined ? body.expectedVersion : queryExpectedVersion;
    return this.expensesService.softDeleteExpense(user, groupId, expenseId, expectedVersion);
  }

  @Post(':expenseId/restore')
  @HttpCode(HttpStatus.OK)
  async restoreExpense(
    @CurrentUser() user: User,
    @Param('groupId') groupId: string,
    @Param('expenseId') expenseId: string,
    @Body() body: { expectedVersion?: unknown },
  ) {
    return this.expensesService.restoreExpense(user, groupId, expenseId, body?.expectedVersion);
  }
}

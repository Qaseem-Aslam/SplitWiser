import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  amountTooLargeMessage,
  computeExpenseSplits,
  formatMinorUnits,
  isSupportedCurrency,
  isValidExpenseId,
  MAX_AMOUNT_MINOR,
  validatePayers,
  type Expense,
  type ExpensePayer,
  type ExpenseRevision,
  type ExpenseSplit,
  type GroupMember,
  type SplitMode,
  type SplitParticipantInput,
  type User,
} from '@splitwiser/shared';
import { generateEntityId } from '../common/constants.js';
import { AppHttpException, VersionConflictException } from '../common/exceptions.js';
import { DATABASE_PROVIDER, type IDatabaseProvider } from '../database/index.js';
import { GroupsService } from '../groups/groups.service.js';
import { buildExpenseDiffs, buildExpenseSnapshot } from './expense-diff.util.js';

const VALID_SPLIT_MODES = new Set<SplitMode>(['EQUAL', 'EXACT', 'PERCENTAGE', 'SHARES']);
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export interface ExpenseWritePayload {
  id?: unknown;
  title?: unknown;
  totalAmount?: unknown;
  currencyCode?: unknown;
  expenseDate?: unknown;
  notes?: unknown;
  splitMode?: unknown;
  payers?: unknown;
  participants?: unknown;
  splits?: unknown;
  expectedVersion?: unknown;
}

interface ValidatedExpenseInput {
  title: string;
  totalAmount: number;
  currencyCode: string;
  expenseDate: string;
  notes: string;
  splitMode: SplitMode;
  payers: ExpensePayer[];
  splits: ExpenseSplit[];
}

@Injectable()
export class ExpensesService {
  constructor(
    @Inject(DATABASE_PROVIDER)
    private readonly db: IDatabaseProvider,
    @Inject(GroupsService)
    private readonly groupsService: GroupsService,
  ) {}

  async createExpense(
    actor: User,
    groupId: string,
    payload: ExpenseWritePayload,
  ): Promise<{ expense: Expense }> {
    const group = await this.groupsService.requireActiveGroupMember(groupId, actor.id);
    this.groupsService.requireWritableGroup(group);

    const nonDepartedMembers = await this.db.repos.groups.getMembers(groupId, {
      includeDeparted: false,
    });
    const pendingUserMap = new Map(
      nonDepartedMembers
        .filter((m) => m.inviteStatus === 'PENDING')
        .map((m) => [m.userId, m]),
    );
    const allowedUserIds = new Set(
      nonDepartedMembers
        .filter((m) => m.inviteStatus === 'ACCEPTED')
        .map((m) => m.userId),
    );

    const hasClientId = payload.id !== undefined && payload.id !== null;
    let expenseId: string;
    if (hasClientId) {
      if (typeof payload.id !== 'string' || !isValidExpenseId(payload.id)) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Expense id must match exp_<24 hex chars>.',
        );
      }
      expenseId = payload.id;
    } else {
      expenseId = generateEntityId('exp');
    }

    const validated = this.validateAndComputeExpense(
      expenseId,
      payload,
      allowedUserIds,
      pendingUserMap,
    );

    const expense = await this.db.transaction(async (repos) => {
      const existing = await repos.expenses.findById(expenseId);
      if (existing) {
        throw new AppHttpException(
          HttpStatus.CONFLICT,
          'EXPENSE_ID_CONFLICT',
          'An expense with this id already exists.',
        );
      }

      const created = await repos.expenses.create({
        id: expenseId,
        groupId,
        title: validated.title,
        totalAmount: validated.totalAmount,
        currencyCode: validated.currencyCode,
        expenseDate: validated.expenseDate,
        notes: validated.notes,
        splitMode: validated.splitMode,
        createdBy: actor.id,
        payers: validated.payers,
        splits: validated.splits,
      });

      await repos.expenseRevisions.append({
        expenseId: created.id,
        revisionNumber: 1,
        eventType: 'CREATED',
        actorUserId: actor.id,
        timestamp: created.createdAt,
        snapshot: buildExpenseSnapshot(created),
        diffs: [],
      });

      await repos.activities.append({
        groupId,
        eventType: 'EXPENSE_CREATED',
        actorUserId: actor.id,
        subjectExpenseId: created.id,
        summary: `${actor.displayName} added "${created.title}" (${formatMinorUnits(
          created.totalAmount,
          created.currencyCode,
        )})`,
        metadata: {
          amount: created.totalAmount,
          currencyCode: created.currencyCode,
          splitMode: created.splitMode,
        },
      });

      return created;
    });

    return { expense };
  }

  async getExpenseDetail(
    actor: User,
    groupId: string,
    expenseId: string,
  ): Promise<{ expense: Expense; revisions: ExpenseRevision[] }> {
    await this.groupsService.requireActiveGroupMember(groupId, actor.id);

    const expense = await this.db.repos.expenses.findById(expenseId);
    if (!expense || expense.groupId !== groupId) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, 'EXPENSE_NOT_FOUND', 'Expense not found.');
    }

    const revisions = await this.db.repos.expenseRevisions.listByExpenseId(expenseId);

    // Ensure actorName is enriched even if a future DB adapter doesn't join users
    const missingActorIds = revisions
      .filter((r) => !r.actorName)
      .map((r) => r.actorUserId);
    if (missingActorIds.length > 0) {
      const users = await this.db.repos.users.findByIds(missingActorIds);
      const nameMap = new Map(users.map((u) => [u.id, u.displayName]));
      for (const rev of revisions) {
        if (!rev.actorName) {
          rev.actorName = nameMap.get(rev.actorUserId) ?? 'Unknown member';
        }
      }
    }

    return { expense, revisions };
  }

  async updateExpense(
    actor: User,
    groupId: string,
    expenseId: string,
    payload: ExpenseWritePayload,
  ): Promise<{ expense: Expense; revision: ExpenseRevision }> {
    const group = await this.groupsService.requireActiveGroupMember(groupId, actor.id);
    this.groupsService.requireWritableGroup(group);

    const expectedVersion = this.parseExpectedVersion(payload.expectedVersion);

    return this.db.transaction(async (repos) => {
      const prior = await repos.expenses.findById(expenseId);
      if (!prior || prior.groupId !== groupId) {
        throw new AppHttpException(
          HttpStatus.NOT_FOUND,
          'EXPENSE_NOT_FOUND',
          'Expense not found.',
        );
      }

      if (prior.isDeleted) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'EXPENSE_DELETED',
          'Cannot edit a deleted expense. Restore it first.',
        );
      }

      // Allow all accepted active group members, plus any departed member already referenced on this expense
      const allMembers = await repos.groups.getMembers(groupId, { includeDeparted: true });
      const pendingUserMap = new Map(
        allMembers
          .filter((m) => m.leftAt === null && m.inviteStatus === 'PENDING')
          .map((m) => [m.userId, m]),
      );
      const activeUserIds = new Set(
        allMembers
          .filter((m) => m.leftAt === null && m.inviteStatus === 'ACCEPTED')
          .map((m) => m.userId),
      );
      for (const p of prior.payers) activeUserIds.add(p.userId);
      for (const s of prior.splits) activeUserIds.add(s.userId);

      const validated = this.validateAndComputeExpense(
        expenseId,
        payload,
        activeUserIds,
        pendingUserMap,
      );

      const lockResult = await repos.expenses.updateWithOptimisticLock({
        id: expenseId,
        expectedVersion,
        title: validated.title,
        totalAmount: validated.totalAmount,
        currencyCode: validated.currencyCode,
        expenseDate: validated.expenseDate,
        notes: validated.notes,
        splitMode: validated.splitMode,
        payers: validated.payers,
        splits: validated.splits,
      });

      if (!lockResult.updated) {
        if (lockResult.reason === 'NOT_FOUND') {
          throw new AppHttpException(
            HttpStatus.NOT_FOUND,
            'EXPENSE_NOT_FOUND',
            'Expense not found.',
          );
        }
        if (lockResult.reason === 'DELETED') {
          throw new AppHttpException(
            HttpStatus.BAD_REQUEST,
            'EXPENSE_DELETED',
            'Cannot edit a deleted expense. Restore it first.',
          );
        }
        const currentExpense = lockResult.currentExpense!;
        const lastEditorName = await this.resolveLastEditorName(repos, expenseId);
        throw new VersionConflictException(
          currentExpense,
          lastEditorName,
          currentExpense.updatedAt,
        );
      }

      const updated = lockResult.expense;

      const userNames = new Map<string, string>(
        allMembers.map((m) => [m.userId, m.displayName]),
      );
      const diffs = buildExpenseDiffs(prior, updated, userNames);

      const revision = await repos.expenseRevisions.append({
        expenseId: updated.id,
        revisionNumber: updated.version,
        eventType: 'UPDATED',
        actorUserId: actor.id,
        timestamp: updated.updatedAt,
        snapshot: buildExpenseSnapshot(updated),
        diffs,
      });

      const amountChanged =
        prior.totalAmount !== updated.totalAmount ||
        prior.currencyCode !== updated.currencyCode;
      const summarySuffix = amountChanged
        ? ` (${formatMinorUnits(prior.totalAmount, prior.currencyCode)} → ${formatMinorUnits(
            updated.totalAmount,
            updated.currencyCode,
          )})`
        : '';

      await repos.activities.append({
        groupId,
        eventType: 'EXPENSE_UPDATED',
        actorUserId: actor.id,
        subjectExpenseId: updated.id,
        summary: `${actor.displayName} edited "${updated.title}"${summarySuffix}`,
        metadata: {
          version: updated.version,
          previousAmount: prior.totalAmount,
          newAmount: updated.totalAmount,
          currencyCode: updated.currencyCode,
        },
      });

      return { expense: updated, revision };
    });
  }

  async softDeleteExpense(
    actor: User,
    groupId: string,
    expenseId: string,
    rawExpectedVersion: unknown,
  ): Promise<{ expense: Expense; revision: ExpenseRevision }> {
    const group = await this.groupsService.requireActiveGroupMember(groupId, actor.id);
    this.groupsService.requireWritableGroup(group);

    const expectedVersion = this.parseExpectedVersion(rawExpectedVersion);

    return this.db.transaction(async (repos) => {
      const prior = await repos.expenses.findById(expenseId);
      if (!prior || prior.groupId !== groupId) {
        throw new AppHttpException(
          HttpStatus.NOT_FOUND,
          'EXPENSE_NOT_FOUND',
          'Expense not found.',
        );
      }
      if (prior.isDeleted) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'EXPENSE_ALREADY_DELETED',
          'Expense is already deleted.',
        );
      }

      const lockResult = await repos.expenses.setDeletedWithOptimisticLock({
        id: expenseId,
        expectedVersion,
        isDeleted: true,
      });

      if (!lockResult.updated) {
        if (lockResult.reason === 'NOT_FOUND' || !lockResult.currentExpense) {
          throw new AppHttpException(
            HttpStatus.NOT_FOUND,
            'EXPENSE_NOT_FOUND',
            'Expense not found.',
          );
        }
        const lastEditorName = await this.resolveLastEditorName(repos, expenseId);
        throw new VersionConflictException(
          lockResult.currentExpense,
          lastEditorName,
          lockResult.currentExpense.updatedAt,
        );
      }

      const updated = lockResult.expense;
      const revision = await repos.expenseRevisions.append({
        expenseId: updated.id,
        revisionNumber: updated.version,
        eventType: 'DELETED',
        actorUserId: actor.id,
        timestamp: updated.updatedAt,
        snapshot: buildExpenseSnapshot(updated),
        diffs: [
          {
            field: 'isDeleted',
            label: 'Status',
            before: 'Active',
            after: 'Deleted',
          },
        ],
      });

      await repos.activities.append({
        groupId,
        eventType: 'EXPENSE_DELETED',
        actorUserId: actor.id,
        subjectExpenseId: updated.id,
        summary: `${actor.displayName} deleted "${updated.title}" (${formatMinorUnits(
          updated.totalAmount,
          updated.currencyCode,
        )})`,
        metadata: { version: updated.version, currencyCode: updated.currencyCode },
      });

      return { expense: updated, revision };
    });
  }

  async restoreExpense(
    actor: User,
    groupId: string,
    expenseId: string,
    rawExpectedVersion: unknown,
  ): Promise<{ expense: Expense; revision: ExpenseRevision }> {
    const group = await this.groupsService.requireActiveGroupMember(groupId, actor.id);
    this.groupsService.requireWritableGroup(group);

    const expectedVersion = this.parseExpectedVersion(rawExpectedVersion);

    return this.db.transaction(async (repos) => {
      const prior = await repos.expenses.findById(expenseId);
      if (!prior || prior.groupId !== groupId) {
        throw new AppHttpException(
          HttpStatus.NOT_FOUND,
          'EXPENSE_NOT_FOUND',
          'Expense not found.',
        );
      }
      if (!prior.isDeleted) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'EXPENSE_NOT_DELETED',
          'Expense is not deleted.',
        );
      }

      const lockResult = await repos.expenses.setDeletedWithOptimisticLock({
        id: expenseId,
        expectedVersion,
        isDeleted: false,
      });

      if (!lockResult.updated) {
        if (lockResult.reason === 'NOT_FOUND' || !lockResult.currentExpense) {
          throw new AppHttpException(
            HttpStatus.NOT_FOUND,
            'EXPENSE_NOT_FOUND',
            'Expense not found.',
          );
        }
        const lastEditorName = await this.resolveLastEditorName(repos, expenseId);
        throw new VersionConflictException(
          lockResult.currentExpense,
          lastEditorName,
          lockResult.currentExpense.updatedAt,
        );
      }

      const updated = lockResult.expense;
      const revision = await repos.expenseRevisions.append({
        expenseId: updated.id,
        revisionNumber: updated.version,
        eventType: 'RESTORED',
        actorUserId: actor.id,
        timestamp: updated.updatedAt,
        snapshot: buildExpenseSnapshot(updated),
        diffs: [
          {
            field: 'isDeleted',
            label: 'Status',
            before: 'Deleted',
            after: 'Active',
          },
        ],
      });

      await repos.activities.append({
        groupId,
        eventType: 'EXPENSE_RESTORED',
        actorUserId: actor.id,
        subjectExpenseId: updated.id,
        summary: `${actor.displayName} restored "${updated.title}" (${formatMinorUnits(
          updated.totalAmount,
          updated.currencyCode,
        )})`,
        metadata: { version: updated.version, currencyCode: updated.currencyCode },
      });

      return { expense: updated, revision };
    });
  }

  private async resolveLastEditorName(
    repos: IDatabaseProvider['repos'],
    expenseId: string,
  ): Promise<string> {
    const revisions = await repos.expenseRevisions.listByExpenseId(expenseId);
    const latest = revisions[revisions.length - 1];
    if (!latest) {
      return 'another member';
    }
    if (latest.actorName) {
      return latest.actorName;
    }
    const user = await repos.users.findById(latest.actorUserId);
    return user?.displayName ?? 'another member';
  }

  private parseExpectedVersion(raw: unknown): number {
    const parsed = typeof raw === 'string' ? Number(raw) : raw;
    if (typeof parsed !== 'number' || !Number.isSafeInteger(parsed) || parsed < 1) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'expectedVersion is required and must be a positive integer.',
      );
    }
    return parsed;
  }

  private validateAndComputeExpense(
    expenseId: string,
    payload: ExpenseWritePayload,
    allowedUserIds: Set<string>,
    pendingUserMap: Map<string, GroupMember>,
  ): ValidatedExpenseInput {
    if (typeof payload.title !== 'string') {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Expense title is required.',
      );
    }
    const title = payload.title.trim();
    if (title.length < 1 || title.length > 120) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Expense title must be between 1 and 120 characters.',
      );
    }

    if (
      typeof payload.totalAmount !== 'number' ||
      !Number.isInteger(payload.totalAmount) ||
      payload.totalAmount <= 0
    ) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'totalAmount must be a positive integer in minor units.',
      );
    }

    if (
      typeof payload.currencyCode !== 'string' ||
      !isSupportedCurrency(payload.currencyCode)
    ) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'UNSUPPORTED_CURRENCY',
        `Unsupported currency: "${String(payload.currencyCode ?? '')}".`,
      );
    }
    const currencyCode = payload.currencyCode.toUpperCase();

    if (payload.totalAmount > MAX_AMOUNT_MINOR) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'AMOUNT_TOO_LARGE',
        amountTooLargeMessage(currencyCode),
      );
    }

    let expenseDate: string;
    if (payload.expenseDate === undefined || payload.expenseDate === null || payload.expenseDate === '') {
      expenseDate = new Date().toISOString().slice(0, 10);
    } else if (typeof payload.expenseDate === 'string' && DATE_REGEX.test(payload.expenseDate)) {
      const parsedDate = new Date(`${payload.expenseDate}T00:00:00.000Z`);
      if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== payload.expenseDate) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'expenseDate must be a valid YYYY-MM-DD date.',
        );
      }
      expenseDate = payload.expenseDate;
    } else {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'expenseDate must be in YYYY-MM-DD format.',
      );
    }

    let notes = '';
    if (payload.notes !== undefined && payload.notes !== null) {
      if (typeof payload.notes !== 'string') {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'notes must be a string.',
        );
      }
      notes = payload.notes.trim();
      if (notes.length > 500) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'notes must be at most 500 characters.',
        );
      }
    }

    if (
      typeof payload.splitMode !== 'string' ||
      !VALID_SPLIT_MODES.has(payload.splitMode as SplitMode)
    ) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'splitMode must be one of EQUAL, EXACT, PERCENTAGE, or SHARES.',
      );
    }
    const splitMode = payload.splitMode as SplitMode;

    if (!Array.isArray(payload.payers) || payload.payers.length === 0) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'At least one payer is required.',
      );
    }

    const payers: ExpensePayer[] = payload.payers.map((item) => {
      if (!item || typeof item !== 'object') {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Invalid payer entry.',
        );
      }
      const p = item as { userId?: unknown; amountPaid?: unknown };
      if (typeof p.userId !== 'string' || !allowedUserIds.has(p.userId)) {
        const pending = typeof p.userId === 'string' ? pendingUserMap.get(p.userId) : undefined;
        if (pending) {
          throw new AppHttpException(
            HttpStatus.BAD_REQUEST,
            'MEMBER_INVITE_PENDING',
            `Cannot include ${pending.displayName} in an expense until they accept the group invitation.`,
          );
        }
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'INVALID_MEMBER',
          `Payer "${String(p.userId ?? '')}" is not an active member of this group.`,
        );
      }
      return {
        userId: p.userId,
        amountPaid: p.amountPaid as number,
      };
    });

    const rawParticipants =
      payload.participants !== undefined ? payload.participants : payload.splits;
    if (!Array.isArray(rawParticipants) || rawParticipants.length === 0) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'At least one split participant is required.',
      );
    }

    const participants: SplitParticipantInput[] = rawParticipants.map((item) => {
      if (!item || typeof item !== 'object') {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Invalid participant entry.',
        );
      }
      const s = item as { userId?: unknown; inputValue?: unknown; amountOwed?: unknown };
      if (typeof s.userId !== 'string' || !allowedUserIds.has(s.userId)) {
        const pending = typeof s.userId === 'string' ? pendingUserMap.get(s.userId) : undefined;
        if (pending) {
          throw new AppHttpException(
            HttpStatus.BAD_REQUEST,
            'MEMBER_INVITE_PENDING',
            `Cannot include ${pending.displayName} in an expense until they accept the group invitation.`,
          );
        }
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'INVALID_MEMBER',
          `Participant "${String(s.userId ?? '')}" is not an active member of this group.`,
        );
      }
      const inputVal =
        s.inputValue !== undefined
          ? (s.inputValue as number | null)
          : splitMode === 'EXACT' && typeof s.amountOwed === 'number'
            ? s.amountOwed
            : null;
      return {
        userId: s.userId,
        inputValue: inputVal,
      };
    });

    try {
      validatePayers(payload.totalAmount, payers);
      const splits = computeExpenseSplits({
        expenseId,
        totalAmount: payload.totalAmount,
        splitMode,
        participants,
      });

      return {
        title,
        totalAmount: payload.totalAmount,
        currencyCode,
        expenseDate,
        notes,
        splitMode,
        payers,
        splits,
      };
    } catch (err) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        err instanceof Error ? err.message : 'Invalid expense split or payer amounts.',
      );
    }
  }
}

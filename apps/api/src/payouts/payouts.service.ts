import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  PAYOUT_METHOD_LABELS,
  type PayoutMethod,
  type PayoutMethodType,
  type User,
} from '@splitwiser/shared';
import { AppHttpException, PayoutForbiddenException } from '../common/exceptions.js';
import { DATABASE_PROVIDER, type IDatabaseProvider } from '../database/index.js';

const VALID_PAYOUT_TYPES = new Set<PayoutMethodType>(
  Object.keys(PAYOUT_METHOD_LABELS) as PayoutMethodType[],
);

export interface CreatePayoutPayload {
  methodType?: unknown;
  accountHolderName?: unknown;
  accountIdentifier?: unknown;
  institutionName?: unknown;
  label?: unknown;
  notes?: unknown;
  isPreferred?: unknown;
}

export interface UpdatePayoutPayload {
  methodType?: unknown;
  accountHolderName?: unknown;
  accountIdentifier?: unknown;
  institutionName?: unknown;
  label?: unknown;
  notes?: unknown;
  isPreferred?: unknown;
}

@Injectable()
export class PayoutsService {
  constructor(
    @Inject(DATABASE_PROVIDER)
    private readonly db: IDatabaseProvider,
  ) {}

  async listMyPayoutMethods(userId: string): Promise<{ payoutMethods: PayoutMethod[] }> {
    const payoutMethods = await this.db.repos.payoutMethods.listByUser(userId);
    return { payoutMethods };
  }

  async createPayoutMethod(
    actor: User,
    payload: CreatePayoutPayload,
  ): Promise<{ payoutMethod: PayoutMethod }> {
    const methodType = this.validateMethodType(payload.methodType);
    const accountHolderName = this.validateRequiredText(
      payload.accountHolderName,
      'Account holder name',
      1,
      100,
    );
    const accountIdentifier = this.validateRequiredText(
      payload.accountIdentifier,
      'Account number or handle',
      1,
      120,
    );
    const institutionName = this.validateOptionalText(
      payload.institutionName,
      'Bank or provider name',
      100,
    );
    const label = this.validateOptionalText(payload.label, 'Short label', 60);
    const notes = this.validateOptionalText(payload.notes, 'Transfer notes', 250);

    const existing = await this.db.repos.payoutMethods.listByUser(actor.id);
    const isPreferred =
      payload.isPreferred === undefined
        ? existing.length === 0
        : Boolean(payload.isPreferred);

    const payoutMethod = await this.db.repos.payoutMethods.create({
      userId: actor.id,
      methodType,
      accountHolderName,
      accountIdentifier,
      institutionName,
      label,
      notes,
      isPreferred,
    });

    return { payoutMethod };
  }

  async updatePayoutMethod(
    actor: User,
    id: string,
    payload: UpdatePayoutPayload,
  ): Promise<{ payoutMethod: PayoutMethod }> {
    const existing = await this.db.repos.payoutMethods.findById(id);
    if (!existing) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        'PAYOUT_METHOD_NOT_FOUND',
        'Payment method not found.',
      );
    }
    if (existing.userId !== actor.id) {
      throw new AppHttpException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
        'You can only edit your own payment methods.',
      );
    }

    const patch: {
      methodType?: PayoutMethodType;
      accountHolderName?: string;
      accountIdentifier?: string;
      institutionName?: string | null;
      label?: string | null;
      notes?: string | null;
      isPreferred?: boolean;
    } = {};

    if (payload.methodType !== undefined) {
      patch.methodType = this.validateMethodType(payload.methodType);
    }
    if (payload.accountHolderName !== undefined) {
      patch.accountHolderName = this.validateRequiredText(
        payload.accountHolderName,
        'Account holder name',
        1,
        100,
      );
    }
    if (payload.accountIdentifier !== undefined) {
      patch.accountIdentifier = this.validateRequiredText(
        payload.accountIdentifier,
        'Account number or handle',
        1,
        120,
      );
    }
    if (payload.institutionName !== undefined) {
      patch.institutionName = this.validateOptionalText(
        payload.institutionName,
        'Bank or provider name',
        100,
      );
    }
    if (payload.label !== undefined) {
      patch.label = this.validateOptionalText(payload.label, 'Short label', 60);
    }
    if (payload.notes !== undefined) {
      patch.notes = this.validateOptionalText(payload.notes, 'Transfer notes', 250);
    }
    if (payload.isPreferred !== undefined) {
      if (typeof payload.isPreferred !== 'boolean') {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Invalid preferred payment method setting.',
        );
      }
      patch.isPreferred = payload.isPreferred;
    }

    const updated = await this.db.repos.payoutMethods.update(id, actor.id, patch);
    if (!updated) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        'PAYOUT_METHOD_NOT_FOUND',
        'Payment method not found.',
      );
    }

    return { payoutMethod: updated };
  }

  async deletePayoutMethod(
    actor: User,
    id: string,
  ): Promise<{ deleted: true; id: string }> {
    const existing = await this.db.repos.payoutMethods.findById(id);
    if (!existing) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        'PAYOUT_METHOD_NOT_FOUND',
        'Payment method not found.',
      );
    }
    if (existing.userId !== actor.id) {
      throw new AppHttpException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
        'You can only remove your own payment methods.',
      );
    }

    await this.db.repos.payoutMethods.delete(id, actor.id);
    return { deleted: true, id };
  }

  /**
   * FR-PAY-04: Strictly enforces shared active group boundary before exposing ANY payout data.
   */
  async getPeerPayoutMethods(
    viewer: User,
    targetUserId: string,
  ): Promise<{
    user: { id: string; displayName: string; status: User['status'] };
    payoutMethods: PayoutMethod[];
  }> {
    if (viewer.id !== targetUserId) {
      const sharesActiveGroup = await this.db.repos.groups.usersShareActiveGroup(
        viewer.id,
        targetUserId,
      );
      if (!sharesActiveGroup) {
        throw new PayoutForbiddenException();
      }
    }

    const target = await this.db.repos.users.findById(targetUserId);
    if (!target) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'User not found.');
    }

    const payoutMethods = await this.db.repos.payoutMethods.listByUser(targetUserId);
    return {
      user: {
        id: target.id,
        displayName: target.displayName,
        status: target.status,
      },
      payoutMethods,
    };
  }

  private validateMethodType(raw: unknown): PayoutMethodType {
    if (typeof raw !== 'string' || !VALID_PAYOUT_TYPES.has(raw as PayoutMethodType)) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Please select a valid payment method type.',
      );
    }
    return raw as PayoutMethodType;
  }

  private validateRequiredText(
    raw: unknown,
    field: string,
    min: number,
    max: number,
  ): string {
    if (typeof raw !== 'string') {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        `${field} is required.`,
      );
    }
    const trimmed = raw.trim();
    if (trimmed.length < min || trimmed.length > max) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        `${field} must be between ${min} and ${max} characters.`,
      );
    }
    return trimmed;
  }

  private validateOptionalText(
    raw: unknown,
    field: string,
    max: number,
  ): string | null {
    if (raw === undefined || raw === null) {
      return null;
    }
    if (typeof raw !== 'string') {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        `Please enter valid text for ${field.toLowerCase()}.`,
      );
    }
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      return null;
    }
    if (trimmed.length > max) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        `${field} must be at most ${max} characters.`,
      );
    }
    return trimmed;
  }
}

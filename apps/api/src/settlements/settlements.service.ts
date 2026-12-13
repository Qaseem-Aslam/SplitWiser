import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  amountTooLargeMessage,
  formatMinorUnits,
  isSupportedCurrency,
  MAX_AMOUNT_MINOR,
  type Settlement,
  type SettlementPaymentMethod,
  type User,
} from '@splitwiser/shared';
import { AuthService } from '../auth/auth.service.js';
import { getWebOrigin } from '../common/constants.js';
import { AppHttpException } from '../common/exceptions.js';
import {
  DATABASE_PROVIDER,
  UniqueConstraintError,
  type IDatabaseProvider,
} from '../database/index.js';
import { EMAIL_PROVIDER, type IEmailProvider } from '../email/email.interface.js';
import { GroupsService } from '../groups/groups.service.js';

const VALID_PAYMENT_METHODS = new Set<SettlementPaymentMethod>(['CASH', 'BANK_TRANSFER']);

export interface CreateSettlementPayload {
  fromUserId?: unknown;
  toUserId?: unknown;
  amount?: unknown;
  currencyCode?: unknown;
  paymentMethod?: unknown;
  payoutMethodLabel?: unknown;
  note?: unknown;
  idempotencyKey?: unknown;
}

export interface CreateSettlementResponse {
  settlement: Settlement;
  duplicatePendingWarning: boolean;
  idempotentReplay: boolean;
}

export interface ExpectedSettlementPayload {
  initiatedBy: string;
  fromUserId: string;
  toUserId: string;
  amount: number;
  currencyCode: string;
  paymentMethod: SettlementPaymentMethod;
  payoutMethodLabel: string | null;
  note: string;
}

function settlementMatchesPayload(
  existing: Settlement,
  expected: ExpectedSettlementPayload,
): boolean {
  return (
    existing.initiatedBy === expected.initiatedBy &&
    existing.fromUserId === expected.fromUserId &&
    existing.toUserId === expected.toUserId &&
    existing.amount === expected.amount &&
    existing.currencyCode === expected.currencyCode &&
    existing.paymentMethod === expected.paymentMethod &&
    (existing.payoutMethodLabel ?? null) === expected.payoutMethodLabel &&
    existing.note === expected.note
  );
}

function resolveIdempotentReplay(
  existing: Settlement,
  expected: ExpectedSettlementPayload,
): CreateSettlementResponse {
  if (!settlementMatchesPayload(existing, expected)) {
    throw new AppHttpException(
      HttpStatus.CONFLICT,
      'IDEMPOTENCY_KEY_MISMATCH',
      'An earlier settlement attempt already went through with different details. Please refresh the group balances and check pending settlements before trying again.',
    );
  }
  return {
    settlement: existing,
    duplicatePendingWarning: false,
    idempotentReplay: true,
  };
}

function formatMethodLabel(method: SettlementPaymentMethod): string {
  return method === 'BANK_TRANSFER' ? 'Bank Transfer' : 'Cash';
}

@Injectable()
export class SettlementsService {
  constructor(
    @Inject(DATABASE_PROVIDER)
    private readonly db: IDatabaseProvider,
    @Inject(EMAIL_PROVIDER)
    private readonly emailProvider: IEmailProvider,
    @Inject(GroupsService)
    private readonly groupsService: GroupsService,
    @Inject(AuthService)
    private readonly authService: AuthService,
  ) {}

  async createSettlement(
    actor: User,
    groupId: string,
    payload: CreateSettlementPayload,
  ): Promise<CreateSettlementResponse> {
    const group = await this.groupsService.requireActiveGroupMember(groupId, actor.id);
    this.groupsService.requireWritableGroup(group);

    if (typeof payload.fromUserId !== 'string' || typeof payload.toUserId !== 'string') {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Please choose both who paid and who received the payment.',
      );
    }

    const fromUserId = payload.fromUserId.trim();
    const toUserId = payload.toUserId.trim();
    if (!fromUserId || !toUserId || fromUserId === toUserId) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'The payer and recipient must be two different people.',
      );
    }

    if (actor.id !== fromUserId && actor.id !== toUserId) {
      throw new AppHttpException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
        'You can only record a settlement if you paid or received the money.',
      );
    }

    if (
      typeof payload.amount !== 'number' ||
      !Number.isInteger(payload.amount) ||
      payload.amount <= 0
    ) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Settlement amount must be greater than zero.',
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

    if (payload.amount > MAX_AMOUNT_MINOR) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'AMOUNT_TOO_LARGE',
        amountTooLargeMessage(currencyCode),
      );
    }

    if (
      typeof payload.paymentMethod !== 'string' ||
      !VALID_PAYMENT_METHODS.has(payload.paymentMethod as SettlementPaymentMethod)
    ) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Please choose Cash or Bank Transfer.',
      );
    }
    const paymentMethod = payload.paymentMethod as SettlementPaymentMethod;

    let payoutMethodLabel: string | null = null;
    if (payload.payoutMethodLabel !== undefined && payload.payoutMethodLabel !== null) {
      if (typeof payload.payoutMethodLabel !== 'string') {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Please enter a valid payment method label.',
        );
      }
      const trimmed = payload.payoutMethodLabel.trim();
      if (trimmed.length > 100) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Payment method label can be at most 100 characters.',
        );
      }
      payoutMethodLabel = trimmed.length > 0 ? trimmed : null;
    }

    let note = '';
    if (payload.note !== undefined && payload.note !== null) {
      if (typeof payload.note !== 'string') {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Please enter valid text for the note.',
        );
      }
      note = payload.note.trim();
      if (note.length > 300) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Note can be at most 300 characters.',
        );
      }
    }

    let idempotencyKey: string | null = null;
    if (payload.idempotencyKey !== undefined && payload.idempotencyKey !== null) {
      if (typeof payload.idempotencyKey !== 'string') {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Invalid submission reference. Please refresh and try again.',
        );
      }
      const trimmed = payload.idempotencyKey.trim();
      if (trimmed.length > 120) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Invalid submission reference. Please refresh and try again.',
        );
      }
      idempotencyKey = trimmed.length > 0 ? trimmed : null;
    }

    const [fromMember, toMember] = await Promise.all([
      this.db.repos.groups.getActiveMembership(groupId, fromUserId),
      this.db.repos.groups.getActiveMembership(groupId, toUserId),
    ]);

    if (!fromMember || !toMember) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'INVALID_MEMBER',
        'Both people must be active members of this group.',
      );
    }

    if (fromMember.inviteStatus === 'PENDING') {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'MEMBER_INVITE_PENDING',
        `Cannot record a settlement with ${fromMember.displayName} until they accept the group invitation.`,
      );
    }
    if (toMember.inviteStatus === 'PENDING') {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'MEMBER_INVITE_PENDING',
        `Cannot record a settlement with ${toMember.displayName} until they accept the group invitation.`,
      );
    }

    const expectedPayload: ExpectedSettlementPayload = {
      initiatedBy: actor.id,
      fromUserId,
      toUserId,
      amount: payload.amount as number,
      currencyCode,
      paymentMethod,
      payoutMethodLabel,
      note,
    };

    const counterparty = actor.id === fromUserId ? toMember : fromMember;
    const formattedAmount = formatMinorUnits(payload.amount, currencyCode);
    const methodLabel = formatMethodLabel(paymentMethod);

    let inviteActionUrl: string | undefined;
    let inviteRawToken: string | undefined;

    let txResult: CreateSettlementResponse;
    try {
      txResult = await this.db.transaction(async (repos) => {
        // Atomic idempotency check inside transaction (prevents TOCTOU races & enforces payload parity)
        if (idempotencyKey) {
          const existing = await repos.settlements.findByIdempotencyKey(
            groupId,
            idempotencyKey,
          );
          if (existing) {
            return resolveIdempotentReplay(existing, expectedPayload);
          }
        }

        const existingPending = await repos.settlements.listPendingForPair(
          groupId,
          fromUserId,
          toUserId,
          currencyCode,
        );
        const duplicatePendingWarning = existingPending.length > 0;

        const created = await repos.settlements.create({
          groupId,
          fromUserId,
          toUserId,
          initiatedBy: actor.id,
          amount: payload.amount as number,
          currencyCode,
          paymentMethod,
          payoutMethodLabel,
          note,
          idempotencyKey,
        });

        await repos.activities.append({
          groupId,
          eventType: 'SETTLEMENT_REQUESTED',
          actorUserId: actor.id,
          subjectSettlementId: created.id,
          summary: `${fromMember.displayName} recorded ${formattedAmount} (${methodLabel}) to ${toMember.displayName} — awaiting confirmation`,
          metadata: {
            amount: created.amount,
            currencyCode: created.currencyCode,
            paymentMethod: created.paymentMethod,
            fromUserId,
            toUserId,
          },
        });

        // FR-SET-05: Settling with an INVITED user issues an invite link so they can sign in & confirm
        if (counterparty.status === 'INVITED') {
          const invite = await this.authService.issueInviteMagicLink(
            repos,
            counterparty.email,
            groupId,
          );
          inviteActionUrl = invite.actionUrl;
          inviteRawToken = invite.rawToken;
        }

        return {
          settlement: created,
          duplicatePendingWarning,
          idempotentReplay: false,
        };
      });
    } catch (err) {
      // Fallback for non-serialized concurrent DB adapters (e.g., PostgreSQL):
      // map a concurrent unique-constraint collision on (group_id, idempotency_key)
      // to either a clean idempotent replay or 409 IDEMPOTENCY_KEY_MISMATCH.
      if (err instanceof UniqueConstraintError && idempotencyKey) {
        const existing = await this.db.repos.settlements.findByIdempotencyKey(
          groupId,
          idempotencyKey,
        );
        if (existing) {
          return resolveIdempotentReplay(existing, expectedPayload);
        }
      }
      throw err;
    }

    if (txResult.idempotentReplay) {
      return txResult;
    }

    // FR-SET-04 & FR-SET-05: Email counterparty
    if (counterparty.status === 'INVITED' && inviteActionUrl && inviteRawToken) {
      await this.emailProvider.sendEmail({
        to: counterparty.email,
        subject: `${actor.displayName} recorded a ${formattedAmount} settlement with you in "${group.name}"`,
        body: `${actor.displayName} recorded a ${formattedAmount} ${methodLabel} settlement with you in "${group.name}".\n\nOpen the invite link below to set your password and confirm or reject this settlement (or register with ${counterparty.email}). Balances update only after your confirmation.\n\n${inviteActionUrl}`,
        actionUrl: inviteActionUrl,
        token: inviteRawToken,
      });
    } else {
      const groupUrl = `${getWebOrigin()}/groups/${group.id}`;
      await this.emailProvider.sendEmail({
        to: counterparty.email,
        subject: `Confirm ${formattedAmount} settlement in "${group.name}"`,
        body: `${actor.displayName} recorded a ${formattedAmount} ${methodLabel} settlement (${fromMember.displayName} → ${toMember.displayName}) in "${group.name}".\n\nOpen the group to confirm or reject it:\n${groupUrl}`,
        actionUrl: groupUrl,
      });
    }

    return txResult;
  }

  async confirmSettlement(
    actor: User,
    groupId: string,
    settlementId: string,
  ): Promise<{ settlement: Settlement }> {
    const group = await this.groupsService.requireActiveGroupMember(groupId, actor.id);
    this.groupsService.requireWritableGroup(group);

    const existing = await this.db.repos.settlements.findById(settlementId);
    if (!existing || existing.groupId !== groupId) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        'SETTLEMENT_NOT_FOUND',
        'Settlement not found.',
      );
    }

    if (actor.id !== existing.fromUserId && actor.id !== existing.toUserId) {
      throw new AppHttpException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
        'Only participants of this settlement can confirm it.',
      );
    }

    // CRITICAL FR-SET-02: Initiator CANNOT self-confirm
    if (existing.initiatedBy === actor.id) {
      throw new AppHttpException(
        HttpStatus.FORBIDDEN,
        'CANNOT_SELF_CONFIRM',
        "You can't confirm a settlement you recorded. The other person must confirm it.",
      );
    }

    if (existing.status !== 'PENDING_CONFIRMATION') {
      throw new AppHttpException(
        HttpStatus.CONFLICT,
        'SETTLEMENT_ALREADY_RESOLVED',
        `This settlement has already been ${existing.status.toLowerCase()}.`,
      );
    }

    const formattedAmount = formatMinorUnits(existing.amount, existing.currencyCode);
    const methodLabel = formatMethodLabel(existing.paymentMethod);

    const confirmed = await this.db.transaction(async (repos) => {
      const res = await repos.settlements.transitionStatus({
        id: settlementId,
        nextStatus: 'CONFIRMED',
        resolvedBy: actor.id,
      });

      if (!res.transitioned) {
        throw new AppHttpException(
          HttpStatus.CONFLICT,
          'SETTLEMENT_ALREADY_RESOLVED',
          'Settlement was already resolved.',
        );
      }

      await repos.activities.append({
        groupId,
        eventType: 'SETTLEMENT_CONFIRMED',
        actorUserId: actor.id,
        subjectSettlementId: res.settlement.id,
        summary: `${actor.displayName} confirmed ${formattedAmount} (${methodLabel}) settlement`,
        metadata: {
          amount: res.settlement.amount,
          currencyCode: res.settlement.currencyCode,
        },
      });

      return res.settlement;
    });

    const initiator = await this.db.repos.users.findById(existing.initiatedBy);
    if (initiator) {
      const groupUrl = `${getWebOrigin()}/groups/${group.id}`;
      await this.emailProvider.sendEmail({
        to: initiator.email,
        subject: `${actor.displayName} confirmed your ${formattedAmount} settlement in "${group.name}"`,
        body: `${actor.displayName} confirmed your ${formattedAmount} ${methodLabel} settlement in "${group.name}". Your balances have been updated.\n\n${groupUrl}`,
        actionUrl: groupUrl,
      });
    }

    return { settlement: confirmed };
  }

  async rejectSettlement(
    actor: User,
    groupId: string,
    settlementId: string,
    rawRejectionNote?: unknown,
  ): Promise<{ settlement: Settlement }> {
    const group = await this.groupsService.requireActiveGroupMember(groupId, actor.id);
    this.groupsService.requireWritableGroup(group);

    let rejectionNote: string | null = null;
    if (rawRejectionNote !== undefined && rawRejectionNote !== null) {
      if (typeof rawRejectionNote !== 'string') {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Please enter valid text for your note.',
        );
      }
      const trimmed = rawRejectionNote.trim();
      if (trimmed.length > 300) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Note can be at most 300 characters.',
        );
      }
      rejectionNote = trimmed.length > 0 ? trimmed : null;
    }

    const existing = await this.db.repos.settlements.findById(settlementId);
    if (!existing || existing.groupId !== groupId) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        'SETTLEMENT_NOT_FOUND',
        'Settlement not found.',
      );
    }

    if (actor.id !== existing.fromUserId && actor.id !== existing.toUserId) {
      throw new AppHttpException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
        'Only participants of this settlement can reject it.',
      );
    }

    if (existing.initiatedBy === actor.id) {
      throw new AppHttpException(
        HttpStatus.FORBIDDEN,
        'CANNOT_SELF_REJECT',
        'You recorded this settlement — tap Cancel instead.',
      );
    }

    if (existing.status !== 'PENDING_CONFIRMATION') {
      throw new AppHttpException(
        HttpStatus.CONFLICT,
        'SETTLEMENT_ALREADY_RESOLVED',
        `This settlement has already been ${existing.status.toLowerCase()}.`,
      );
    }

    const formattedAmount = formatMinorUnits(existing.amount, existing.currencyCode);
    const methodLabel = formatMethodLabel(existing.paymentMethod);

    const rejected = await this.db.transaction(async (repos) => {
      const res = await repos.settlements.transitionStatus({
        id: settlementId,
        nextStatus: 'REJECTED',
        resolvedBy: actor.id,
        rejectionNote,
      });

      if (!res.transitioned) {
        throw new AppHttpException(
          HttpStatus.CONFLICT,
          'SETTLEMENT_ALREADY_RESOLVED',
          'Settlement was already resolved.',
        );
      }

      await repos.activities.append({
        groupId,
        eventType: 'SETTLEMENT_REJECTED',
        actorUserId: actor.id,
        subjectSettlementId: res.settlement.id,
        summary: rejectionNote
          ? `${actor.displayName} rejected ${formattedAmount} (${methodLabel}) settlement: "${rejectionNote}"`
          : `${actor.displayName} rejected ${formattedAmount} (${methodLabel}) settlement`,
        metadata: {
          amount: res.settlement.amount,
          currencyCode: res.settlement.currencyCode,
          rejectionNote,
        },
      });

      return res.settlement;
    });

    const initiator = await this.db.repos.users.findById(existing.initiatedBy);
    if (initiator) {
      const groupUrl = `${getWebOrigin()}/groups/${group.id}`;
      const noteLine = rejectionNote ? `\nReason: "${rejectionNote}"` : '';
      await this.emailProvider.sendEmail({
        to: initiator.email,
        subject: `${actor.displayName} rejected your ${formattedAmount} settlement in "${group.name}"`,
        body: `${actor.displayName} rejected your ${formattedAmount} ${methodLabel} settlement in "${group.name}".${noteLine}\n\nOpen the group to review:\n${groupUrl}`,
        actionUrl: groupUrl,
      });
    }

    return { settlement: rejected };
  }

  async cancelSettlement(
    actor: User,
    groupId: string,
    settlementId: string,
  ): Promise<{ settlement: Settlement }> {
    const group = await this.groupsService.requireActiveGroupMember(groupId, actor.id);
    this.groupsService.requireWritableGroup(group);

    const existing = await this.db.repos.settlements.findById(settlementId);
    if (!existing || existing.groupId !== groupId) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        'SETTLEMENT_NOT_FOUND',
        'Settlement not found.',
      );
    }

    if (existing.initiatedBy !== actor.id) {
      throw new AppHttpException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
        'Only the person who recorded this settlement can cancel it.',
      );
    }

    if (existing.status !== 'PENDING_CONFIRMATION') {
      throw new AppHttpException(
        HttpStatus.CONFLICT,
        'SETTLEMENT_ALREADY_RESOLVED',
        `This settlement has already been ${existing.status.toLowerCase()}.`,
      );
    }

    const formattedAmount = formatMinorUnits(existing.amount, existing.currencyCode);

    const cancelled = await this.db.transaction(async (repos) => {
      const res = await repos.settlements.transitionStatus({
        id: settlementId,
        nextStatus: 'CANCELLED',
        resolvedBy: actor.id,
      });

      if (!res.transitioned) {
        throw new AppHttpException(
          HttpStatus.CONFLICT,
          'SETTLEMENT_ALREADY_RESOLVED',
          'Settlement was already resolved.',
        );
      }

      await repos.activities.append({
        groupId,
        eventType: 'SETTLEMENT_CANCELLED',
        actorUserId: actor.id,
        subjectSettlementId: res.settlement.id,
        summary: `${actor.displayName} cancelled pending ${formattedAmount} settlement`,
        metadata: {
          amount: res.settlement.amount,
          currencyCode: res.settlement.currencyCode,
        },
      });

      return res.settlement;
    });

    return { settlement: cancelled };
  }
}

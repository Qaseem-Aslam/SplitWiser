import { HttpException, HttpStatus } from '@nestjs/common';
import type { Expense } from '@splitwiser/shared';

export interface StructuredErrorOptions {
  code: string;
  message: string;
  details?: unknown;
}

export class AppHttpException extends HttpException {
  readonly code: string;
  readonly errorMessage: string;
  readonly details?: unknown;

  constructor(status: HttpStatus, code: string, message: string, details?: unknown) {
    super(
      {
        error: {
          code,
          message,
          ...(details !== undefined ? { details } : {}),
        },
      },
      status,
    );
    this.code = code;
    this.errorMessage = message;
    this.message = message;
    this.details = details;
  }
}

export class VersionConflictException extends AppHttpException {
  constructor(currentExpense: Expense, lastEditorName: string, updatedAt: string) {
    super(
      HttpStatus.CONFLICT,
      'CONFLICT_VERSION',
      `Updated by ${lastEditorName} — reload latest changes before saving.`,
      {
        currentExpense,
        lastEditorName,
        updatedAt,
      },
    );
  }
}

export class LeaveGroupBlockedException extends AppHttpException {
  constructor(
    message: string,
    details: {
      unsettledCurrencies: Array<{ currencyCode: string; netMinor: number }>;
      pendingSettlementsCount: number;
    },
  ) {
    super(HttpStatus.CONFLICT, 'LEAVE_BLOCKED', message, details);
  }
}

export class PayoutForbiddenException extends AppHttpException {
  constructor() {
    super(
      HttpStatus.FORBIDDEN,
      'FORBIDDEN_PAYOUT',
      'You can only view payout details for users who share an active group with you.',
    );
  }
}

export class RateLimitException extends AppHttpException {
  constructor(message = 'Too many requests. Please wait a few minutes and try again.') {
    super(HttpStatus.TOO_MANY_REQUESTS, 'RATE_LIMITED', message);
  }
}

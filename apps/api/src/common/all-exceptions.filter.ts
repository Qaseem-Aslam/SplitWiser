import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { ApiErrorPayload } from '@splitwiser/shared';
import type { Response } from 'express';
import {
  CheckConstraintError,
  ForeignKeyConstraintError,
  UniqueConstraintError,
} from '../database/index.js';
import { AppHttpException } from './exceptions.js';

function statusToDefaultCode(status: number): string {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return 'BAD_REQUEST';
    case HttpStatus.UNAUTHORIZED:
      return 'UNAUTHORIZED';
    case HttpStatus.FORBIDDEN:
      return 'FORBIDDEN';
    case HttpStatus.NOT_FOUND:
      return 'NOT_FOUND';
    case HttpStatus.CONFLICT:
      return 'CONFLICT';
    case HttpStatus.TOO_MANY_REQUESTS:
      return 'RATE_LIMITED';
    default:
      return status >= 500 ? 'INTERNAL_ERROR' : 'HTTP_ERROR';
  }
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    if (exception instanceof AppHttpException) {
      const status = exception.getStatus();
      const payload: ApiErrorPayload = {
        error: {
          code: exception.code,
          message: exception.errorMessage || exception.message,
          ...(exception.details !== undefined ? { details: exception.details } : {}),
        },
      };
      response.status(status).json(payload);
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const rawResponse = exception.getResponse();
      let message = exception.message;

      if (typeof rawResponse === 'string') {
        message = rawResponse;
      } else if (rawResponse && typeof rawResponse === 'object' && 'message' in rawResponse) {
        const rawMsg = (rawResponse as { message?: unknown }).message;
        if (Array.isArray(rawMsg)) {
          message = rawMsg.join('; ');
        } else if (typeof rawMsg === 'string') {
          message = rawMsg;
        }
      }

      const payload: ApiErrorPayload = {
        error: {
          code: statusToDefaultCode(status),
          message,
        },
      };
      response.status(status).json(payload);
      return;
    }

    if (exception instanceof UniqueConstraintError) {
      const payload: ApiErrorPayload = {
        error: {
          code: 'CONFLICT',
          message: exception.message || 'This item already exists.',
        },
      };
      response.status(HttpStatus.CONFLICT).json(payload);
      return;
    }

    if (
      exception instanceof CheckConstraintError ||
      exception instanceof ForeignKeyConstraintError
    ) {
      const payload: ApiErrorPayload = {
        error: {
          code: 'VALIDATION_ERROR',
          message: exception.message || 'Invalid input.',
        },
      };
      response.status(HttpStatus.BAD_REQUEST).json(payload);
      return;
    }

    if (process.env.NODE_ENV !== 'test') {
      console.error('[SplitWiser API] Unhandled error:', exception);
    }

    const payload: ApiErrorPayload = {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Something went wrong. Please try again.',
      },
    };
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json(payload);
  }
}

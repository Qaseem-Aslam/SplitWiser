import { createParamDecorator, ExecutionContext, HttpStatus } from '@nestjs/common';
import type { User } from '@splitwiser/shared';
import type { AuthenticatedRequest } from './auth.guard.js';
import { AppHttpException } from './exceptions.js';

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): User => {
    const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.user) {
      throw new AppHttpException(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Authentication required.',
      );
    }
    return request.user;
  },
);

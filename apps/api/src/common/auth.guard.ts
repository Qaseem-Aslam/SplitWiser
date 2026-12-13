import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { User } from '@splitwiser/shared';
import type { Request } from 'express';
import { DATABASE_PROVIDER, type IDatabaseProvider } from '../database/index.js';
import { hashToken, SESSION_COOKIE_NAME } from './constants.js';
import { AppHttpException } from './exceptions.js';

export interface AuthenticatedRequest extends Request {
  user?: User;
  sessionTokenHash?: string;
}

export function extractSessionToken(req: Request): string | null {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const cookieToken = cookies?.[SESSION_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.trim().length > 0) {
    return cookieToken.trim();
  }

  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer.length > 0) {
      return bearer;
    }
  }

  return null;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(DATABASE_PROVIDER)
    private readonly db: IDatabaseProvider,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const rawToken = extractSessionToken(req);

    if (!rawToken) {
      throw new AppHttpException(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Authentication required. Please sign in.',
      );
    }

    const tokenHash = hashToken(rawToken);
    const session = await this.db.repos.sessions.findValidByTokenHash(tokenHash);
    if (!session) {
      throw new AppHttpException(
        HttpStatus.UNAUTHORIZED,
        'SESSION_EXPIRED',
        'Your session is invalid or has expired. Please sign in again.',
      );
    }

    const authRecord = await this.db.repos.users.findAuthById(session.userId);
    if (
      !authRecord ||
      authRecord.user.status !== 'ACTIVE' ||
      authRecord.emailVerifiedAt === null
    ) {
      throw new AppHttpException(
        HttpStatus.UNAUTHORIZED,
        'UNAUTHORIZED',
        'Account is not active or email is not verified.',
      );
    }

    // Attach sanitized User object only — never expose passwordHash
    req.user = authRecord.user;
    req.sessionTokenHash = tokenHash;
    return true;
  }
}

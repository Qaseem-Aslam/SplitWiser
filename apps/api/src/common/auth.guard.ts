import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { User } from '@splitwiser/shared';
import type { Request } from 'express';
import {
  DATABASE_PROVIDER,
  type IDatabaseProvider,
  type UserAuthRecord,
} from '../database/index.js';
import { hashToken, SESSION_COOKIE_NAME } from './constants.js';
import { AppHttpException } from './exceptions.js';
import {
  computePasswordVersionHash,
  isSessionTokenRevoked,
  isStatelessSessionFallbackEnabled,
  verifySignedSessionToken,
} from './session-token.js';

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
    if (isSessionTokenRevoked(tokenHash)) {
      throw new AppHttpException(
        HttpStatus.UNAUTHORIZED,
        'SESSION_EXPIRED',
        'Your session is invalid or has expired. Please sign in again.',
      );
    }

    const session = await this.db.repos.sessions.findValidByTokenHash(tokenHash);
    let authRecord: UserAuthRecord | null = null;

    if (session) {
      authRecord = await this.db.repos.users.findAuthById(session.userId);
    } else if (isStatelessSessionFallbackEnabled()) {
      const payload = verifySignedSessionToken(rawToken);
      if (!payload) {
        throw new AppHttpException(
          HttpStatus.UNAUTHORIZED,
          'SESSION_EXPIRED',
          'Your session is invalid or has expired. Please sign in again.',
        );
      }

      authRecord = await this.db.repos.users.findAuthById(payload.uid);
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

      if (computePasswordVersionHash(authRecord.passwordHash) !== payload.pvh) {
        throw new AppHttpException(
          HttpStatus.UNAUTHORIZED,
          'SESSION_EXPIRED',
          'Your session is invalid or has expired. Please sign in again.',
        );
      }

      // Best-effort re-hydration into local DB so subsequent requests hit the DB fast path
      await this.db.repos.sessions
        .create({
          tokenHash,
          userId: authRecord.user.id,
          expiresAt: new Date(payload.exp).toISOString(),
        })
        .catch(() => {});
    } else {
      throw new AppHttpException(
        HttpStatus.UNAUTHORIZED,
        'SESSION_EXPIRED',
        'Your session is invalid or has expired. Please sign in again.',
      );
    }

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

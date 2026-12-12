import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  canonicalizeEmail,
  deriveDisplayNameFromEmail,
  isValidEmail,
  type User,
} from '@splitwiser/shared';
import {
  generateSecureToken,
  getWebOrigin,
  hashToken,
  INVITE_MAGIC_LINK_TTL_MS,
  LOGIN_MAGIC_LINK_TTL_MS,
  MAGIC_LINK_MAX_PER_WINDOW,
  MAGIC_LINK_RATE_LIMIT_WINDOW_MS,
  SESSION_TTL_MS,
} from '../common/constants.js';
import { AppHttpException, RateLimitException } from '../common/exceptions.js';
import {
  DATABASE_PROVIDER,
  type IDatabaseProvider,
  type IRepositories,
} from '../database/index.js';
import { EMAIL_PROVIDER, type IEmailProvider } from '../email/email.interface.js';

export interface VerifyMagicLinkResult {
  user: User;
  isNewUser: boolean;
  groupId: string | null;
  rawSessionToken: string;
}

export interface IssuedInviteLink {
  email: string;
  rawToken: string;
  actionUrl: string;
  expiresAt: string;
}

@Injectable()
export class AuthService {
  // Sliding-window per-IP rate limit tracker (PRD Section 7: rate-limited per email and IP)
  private readonly ipRequestTimestamps = new Map<string, number[]>();

  constructor(
    @Inject(DATABASE_PROVIDER)
    private readonly db: IDatabaseProvider,
    @Inject(EMAIL_PROVIDER)
    private readonly emailProvider: IEmailProvider,
  ) {}

  private enforceIpRateLimit(clientIp?: string): void {
    if (!clientIp) return;
    const maxPerIp = Number(process.env.MAGIC_LINK_IP_MAX_PER_WINDOW ?? 25);
    const now = Date.now();
    const cutoff = now - MAGIC_LINK_RATE_LIMIT_WINDOW_MS;
    const recent = (this.ipRequestTimestamps.get(clientIp) ?? []).filter((ts) => ts >= cutoff);
    if (recent.length >= maxPerIp) {
      this.ipRequestTimestamps.set(clientIp, recent);
      throw new RateLimitException(
        'Too many login requests from this network. Please wait 15 minutes and try again.',
      );
    }
    recent.push(now);
    this.ipRequestTimestamps.set(clientIp, recent);
  }

  async requestMagicLink(
    rawEmail: unknown,
    clientIp?: string,
  ): Promise<{ sent: true; email: string }> {
    if (typeof rawEmail !== 'string' || !isValidEmail(rawEmail)) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'INVALID_EMAIL',
        'Please enter a valid email address.',
      );
    }

    this.enforceIpRateLimit(clientIp);

    const email = canonicalizeEmail(rawEmail);
    const sinceIso = new Date(Date.now() - MAGIC_LINK_RATE_LIMIT_WINDOW_MS).toISOString();
    const recentCount = await this.db.repos.magicLinks.countRecentByEmail(email, sinceIso);

    if (recentCount >= MAGIC_LINK_MAX_PER_WINDOW) {
      throw new RateLimitException(
        'Too many login link requests for this email. Please wait 15 minutes and try again.',
      );
    }

    const rawToken = generateSecureToken();
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + LOGIN_MAGIC_LINK_TTL_MS).toISOString();

    await this.db.repos.magicLinks.create({
      tokenHash,
      email,
      purpose: 'LOGIN',
      expiresAt,
      groupId: null,
    });

    const actionUrl = `${getWebOrigin()}/?token=${rawToken}`;
    await this.emailProvider.sendEmail({
      to: email,
      subject: 'Your SplitWiser sign-in link',
      body: `Click the link below to sign in to SplitWiser. This link expires in 15 minutes and can only be used once.\n\n${actionUrl}`,
      actionUrl,
      token: rawToken,
    });

    return { sent: true, email };
  }

  /**
   * Creates a 7-day INVITE magic link inside an existing transaction or standalone repository context.
   */
  async issueInviteMagicLink(
    repos: IRepositories,
    email: string,
    groupId: string,
  ): Promise<IssuedInviteLink> {
    const canonical = canonicalizeEmail(email);
    const rawToken = generateSecureToken();
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + INVITE_MAGIC_LINK_TTL_MS).toISOString();

    await repos.magicLinks.create({
      tokenHash,
      email: canonical,
      purpose: 'INVITE',
      groupId,
      expiresAt,
    });

    const actionUrl = `${getWebOrigin()}/?token=${rawToken}`;
    return {
      email: canonical,
      rawToken,
      actionUrl,
      expiresAt,
    };
  }

  async verifyMagicLink(rawTokenInput: unknown): Promise<VerifyMagicLinkResult> {
    if (typeof rawTokenInput !== 'string' || rawTokenInput.trim().length < 16) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'MAGIC_LINK_INVALID',
        'Invalid or malformed magic link token.',
      );
    }

    const rawToken = rawTokenInput.trim();
    const tokenHash = hashToken(rawToken);
    const nowIso = new Date().toISOString();

    const record = await this.db.repos.magicLinks.findByTokenHash(tokenHash);
    if (!record) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'MAGIC_LINK_INVALID',
        'This magic link is invalid.',
      );
    }

    if (record.usedAt !== null) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'MAGIC_LINK_USED',
        'This magic link has already been used. Request a fresh link to sign in.',
        { email: record.email },
      );
    }

    if (record.expiresAt <= nowIso) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'MAGIC_LINK_EXPIRED',
        'This magic link has expired. Request a fresh link to sign in.',
        { email: record.email },
      );
    }

    return this.db.transaction(async (repos) => {
      const consumed = await repos.magicLinks.consume(tokenHash, nowIso);
      if (!consumed) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'MAGIC_LINK_USED',
          'This magic link has already been used.',
          { email: record.email },
        );
      }

      const existing = await repos.users.findByEmail(record.email);
      let user: User;
      let isNewUser: boolean;

      if (!existing) {
        user = await repos.users.createActive({
          email: record.email,
          displayName: deriveDisplayNameFromEmail(record.email),
        });
        isNewUser = true;
      } else if (existing.status === 'INVITED') {
        const activated = await repos.users.activateUser(existing.id, existing.displayName);
        if (!activated) {
          throw new AppHttpException(
            HttpStatus.CONFLICT,
            'ACTIVATION_CONFLICT',
            'Account was already activated. Please try signing in again.',
          );
        }
        user = activated;
        isNewUser = true;

        // Log MEMBER_JOINED in every group where this email-bound INVITED user was already a member
        const inheritedGroups = await repos.groups.listForUser(user.id, {
          includeArchived: true,
        });
        for (const group of inheritedGroups) {
          await repos.activities.append({
            groupId: group.id,
            eventType: 'MEMBER_JOINED',
            actorUserId: user.id,
            summary: `${user.displayName} joined SplitWiser`,
            metadata: { inherited: true },
          });
        }
      } else {
        user = existing;
        isNewUser = false;
      }

      const rawSessionToken = generateSecureToken();
      const sessionExpiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
      await repos.sessions.create({
        tokenHash: hashToken(rawSessionToken),
        userId: user.id,
        expiresAt: sessionExpiresAt,
      });

      return {
        user,
        isNewUser,
        groupId: record.groupId,
        rawSessionToken,
      };
    });
  }

  async logout(rawSessionToken: string | null): Promise<void> {
    if (!rawSessionToken) {
      return;
    }
    await this.db.repos.sessions.deleteByTokenHash(hashToken(rawSessionToken));
  }

  async updateDisplayName(userId: string, rawDisplayName: unknown): Promise<User> {
    if (typeof rawDisplayName !== 'string') {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Display name must be a string.',
      );
    }

    const trimmed = rawDisplayName.trim();
    if (trimmed.length < 1 || trimmed.length > 60) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Display name must be between 1 and 60 characters.',
      );
    }

    const updated = await this.db.repos.users.updateDisplayName(userId, trimmed);
    if (!updated) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'User not found.');
    }
    return updated;
  }
}

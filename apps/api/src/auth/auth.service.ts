import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import {
  canonicalizeEmail,
  deriveDisplayNameFromEmail,
  isValidEmail,
  type User,
} from '@splitwiser/shared';
import {
  BCRYPT_COST_ROUNDS,
  EMAIL_VERIFICATION_TTL_MS,
  generateSecureToken,
  getWebOrigin,
  hashToken,
  INVITE_MAGIC_LINK_TTL_MS,
  LOGIN_DEVICE_MAX_PER_WINDOW,
  LOGIN_EMAIL_DEVICE_MAX_PER_WINDOW,
  LOGIN_EMAIL_GLOBAL_MAX_PER_WINDOW,
  LOGIN_EMAIL_IP_MAX_PER_WINDOW,
  LOGIN_MAX_ATTEMPTS_PER_WINDOW,
  MAGIC_LINK_MAX_PER_WINDOW,
  MAGIC_LINK_RATE_LIMIT_WINDOW_MS,
  PASSWORD_RESET_TTL_MS,
  SESSION_TTL_MS,
} from '../common/constants.js';
import { AppHttpException, RateLimitException } from '../common/exceptions.js';
import {
  createSignedSessionToken,
  markSessionTokenRevoked,
  verifySignedSessionToken,
} from '../common/session-token.js';
import {
  DATABASE_PROVIDER,
  type IDatabaseProvider,
  type IRepositories,
} from '../database/index.js';
import { EMAIL_PROVIDER, type IEmailProvider } from '../email/email.interface.js';

// Precomputed valid bcrypt hash used for constant-time comparison when account/password is missing
const DUMMY_BCRYPT_HASH = bcrypt.hashSync(
  'splitwiser-dummy-timing-guard-password',
  BCRYPT_COST_ROUNDS,
);

export interface IssuedInviteLink {
  email: string;
  rawToken: string;
  actionUrl: string;
  expiresAt: string;
}

export interface InvitePreviewResult {
  email: string;
  displayName: string;
  groupName: string | null;
  groupId: string | null;
  alreadyActive: boolean;
}

export interface SessionAuthResult {
  user: User;
  isNewUser: boolean;
  groupId?: string | null;
  rawSessionToken: string;
}

export interface LoginClientContext {
  clientIp?: string;
  deviceId?: string;
}

@Injectable()
export class AuthService {
  // Sliding-window rate limit trackers (PRD Section 7: rate-limited per email, device, and IP)
  private readonly ipEmailActionTimestamps = new Map<string, number[]>();
  private readonly forgotPasswordEmailTimestamps = new Map<string, number[]>();
  private readonly emailIpDeviceLoginTimestamps = new Map<string, number[]>();
  private readonly emailIpLoginTimestamps = new Map<string, number[]>();
  private readonly emailDeviceLoginTimestamps = new Map<string, number[]>();
  private readonly emailGlobalLoginTimestamps = new Map<string, number[]>();
  private readonly deviceLoginTimestamps = new Map<string, number[]>();
  private readonly ipLoginTimestamps = new Map<string, number[]>();

  constructor(
    @Inject(DATABASE_PROVIDER)
    private readonly db: IDatabaseProvider,
    @Inject(EMAIL_PROVIDER)
    private readonly emailProvider: IEmailProvider,
  ) {}

  private getRecentTimestamps(
    bucket: Map<string, number[]>,
    key: string,
    cutoff: number,
  ): number[] {
    const existing = bucket.get(key);
    if (!existing || existing.length === 0) {
      return [];
    }
    const recent = existing.filter((ts) => ts >= cutoff);
    if (recent.length === 0) {
      bucket.delete(key);
    } else if (recent.length !== existing.length) {
      bucket.set(key, recent);
    }
    return recent;
  }

  private enforceSlidingWindow(
    bucket: Map<string, number[]>,
    key: string,
    maxRequests: number,
    message: string,
  ): void {
    const now = Date.now();
    const cutoff = now - MAGIC_LINK_RATE_LIMIT_WINDOW_MS;
    const recent = this.getRecentTimestamps(bucket, key, cutoff);
    if (recent.length >= maxRequests) {
      throw new RateLimitException(message);
    }
    recent.push(now);
    bucket.set(key, recent);
  }

  private enforceEmailActionIpLimit(clientIp?: string): void {
    if (!clientIp) return;
    const maxPerIp = Number(process.env.AUTH_IP_MAX_PER_WINDOW ?? 100);
    this.enforceSlidingWindow(
      this.ipEmailActionTimestamps,
      clientIp,
      maxPerIp,
      'Too many authentication requests from this network. Please wait 15 minutes and try again.',
    );
  }

  private enforceLoginRateLimit(
    email: string,
    clientContext?: LoginClientContext | string,
  ): { comboKey: string } {
    const ctx: LoginClientContext =
      typeof clientContext === 'string'
        ? { clientIp: clientContext }
        : (clientContext ?? {});
    const ip = ctx.clientIp?.trim() || 'unknown';
    const device = ctx.deviceId?.trim() || 'unknown';

    const now = Date.now();
    const cutoff = now - MAGIC_LINK_RATE_LIMIT_WINDOW_MS;

    const maxCombo = LOGIN_MAX_ATTEMPTS_PER_WINDOW;
    const maxEmailIp = LOGIN_EMAIL_IP_MAX_PER_WINDOW;
    const maxEmailDevice = LOGIN_EMAIL_DEVICE_MAX_PER_WINDOW;
    const maxEmailGlobal = LOGIN_EMAIL_GLOBAL_MAX_PER_WINDOW;
    const maxDevice = Number(
      process.env.LOGIN_DEVICE_MAX_PER_WINDOW ?? LOGIN_DEVICE_MAX_PER_WINDOW,
    );
    const maxIp = Number(process.env.LOGIN_IP_MAX_PER_WINDOW ?? 100);

    const comboKey = `${email}|${ip}|${device}`;
    const emailIpKey = `${email}|${ip}`;
    const emailDeviceKey = `${email}|${device}`;

    const checks: Array<{
      bucket: Map<string, number[]>;
      key: string;
      max: number;
      message: string;
    }> = [
      {
        bucket: this.emailIpDeviceLoginTimestamps,
        key: comboKey,
        max: maxCombo,
        message:
          'Too many sign-in attempts for this account from this device and network. Please wait 15 minutes and try again.',
      },
      {
        bucket: this.emailIpLoginTimestamps,
        key: emailIpKey,
        max: maxEmailIp,
        message:
          'Too many sign-in attempts for this account from this network. Please wait 15 minutes and try again.',
      },
      {
        bucket: this.emailDeviceLoginTimestamps,
        key: emailDeviceKey,
        max: maxEmailDevice,
        message:
          'Too many sign-in attempts for this account from this device. Please wait 15 minutes and try again.',
      },
      {
        bucket: this.emailGlobalLoginTimestamps,
        key: email,
        max: maxEmailGlobal,
        message:
          'Too many sign-in attempts for this account. Please wait 15 minutes and try again.',
      },
      {
        bucket: this.deviceLoginTimestamps,
        key: device,
        max: maxDevice,
        message:
          'Too many sign-in attempts from this device. Please wait 15 minutes and try again.',
      },
      {
        bucket: this.ipLoginTimestamps,
        key: ip,
        max: maxIp,
        message:
          'Too many sign-in attempts from this network. Please wait 15 minutes and try again.',
      },
    ];

    // Check ALL dimensions before recording so rejected requests do not pollute other buckets
    const snapshots = checks.map((c) => ({
      ...c,
      recent: this.getRecentTimestamps(c.bucket, c.key, cutoff),
    }));

    for (const entry of snapshots) {
      if (entry.recent.length >= entry.max) {
        throw new RateLimitException(entry.message);
      }
    }

    for (const entry of snapshots) {
      entry.recent.push(now);
      entry.bucket.set(entry.key, entry.recent);
    }

    return { comboKey };
  }

  private validateEmailInput(rawEmail: unknown): string {
    if (typeof rawEmail !== 'string' || !isValidEmail(rawEmail)) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'INVALID_EMAIL',
        'Please enter a valid email address.',
      );
    }
    return canonicalizeEmail(rawEmail);
  }

  private validatePasswordInput(rawPassword: unknown, fieldName = 'Password'): string {
    if (typeof rawPassword !== 'string') {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        `${fieldName} must be a string.`,
      );
    }
    if (rawPassword.length < 8 || rawPassword.length > 128) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        `${fieldName} must be between 8 and 128 characters.`,
      );
    }
    return rawPassword;
  }

  private validateOptionalDisplayName(rawDisplayName: unknown): string | undefined {
    if (rawDisplayName === undefined || rawDisplayName === null) {
      return undefined;
    }
    if (typeof rawDisplayName !== 'string') {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Display name must be a string.',
      );
    }
    const trimmed = rawDisplayName.trim();
    if (trimmed.length === 0) {
      return undefined;
    }
    if (trimmed.length > 60) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Display name must be between 1 and 60 characters.',
      );
    }
    return trimmed;
  }

  private async logMemberJoinedInInheritedGroups(
    repos: IRepositories,
    user: User,
  ): Promise<void> {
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
  }

  /**
   * Registers an email + password account in unverified INVITED state and sends a
   * mandatory 24-hour email verification link. Issues NO session cookie until verified.
   */
  async register(
    payload: { email?: unknown; password?: unknown; displayName?: unknown },
    clientIp?: string,
  ): Promise<{ requiresVerification: true; email: string }> {
    const email = this.validateEmailInput(payload.email);
    const password = this.validatePasswordInput(payload.password, 'Password');
    const displayName = this.validateOptionalDisplayName(payload.displayName);

    this.enforceEmailActionIpLimit(clientIp);

    const sinceIso = new Date(Date.now() - MAGIC_LINK_RATE_LIMIT_WINDOW_MS).toISOString();
    const recentVerifications = await this.db.repos.magicLinks.countRecentByEmail(
      email,
      sinceIso,
      'EMAIL_VERIFICATION',
    );
    if (recentVerifications >= MAGIC_LINK_MAX_PER_WINDOW) {
      throw new RateLimitException(
        'Too many verification emails requested for this address. Please wait 15 minutes and try again.',
      );
    }

    const existingAuth = await this.db.repos.users.findAuthByEmail(email);
    if (existingAuth && existingAuth.user.status === 'ACTIVE') {
      throw new AppHttpException(
        HttpStatus.CONFLICT,
        'EMAIL_ALREADY_REGISTERED',
        'An account with this email already exists. Please sign in instead.',
      );
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_COST_ROUNDS);
    const rawToken = generateSecureToken();
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS).toISOString();

    await this.db.transaction(async (repos) => {
      const current = await repos.users.findAuthByEmail(email);
      if (current && current.user.status === 'ACTIVE') {
        throw new AppHttpException(
          HttpStatus.CONFLICT,
          'EMAIL_ALREADY_REGISTERED',
          'An account with this email already exists. Please sign in instead.',
        );
      }

      if (current) {
        // Existing INVITED user: store passwordHash while staying INVITED + unverified (zero group leakage)
        await repos.users.setInvitedCredentials(current.user.id, {
          passwordHash,
          ...(displayName !== undefined ? { displayName } : {}),
        });
      } else {
        await repos.users.createInvited({
          email,
          displayName: displayName ?? deriveDisplayNameFromEmail(email),
          passwordHash,
        });
      }

      await repos.magicLinks.create({
        tokenHash,
        email,
        purpose: 'EMAIL_VERIFICATION',
        expiresAt,
        groupId: null,
      });
    });

    const actionUrl = `${getWebOrigin()}/?verifyToken=${rawToken}`;
    await this.emailProvider.sendEmail({
      to: email,
      subject: 'Verify your SplitWiser email address',
      body: `Welcome to SplitWiser! Click the link below to verify your email address and activate your account. This verification link expires in 24 hours and can only be used once.\n\n${actionUrl}`,
      actionUrl,
      token: rawToken,
    });

    return { requiresVerification: true, email };
  }

  /**
   * Authenticates an ACTIVE, email-verified user using canonical email + bcrypt password.
   * Blocks unverified accounts with 403 EMAIL_NOT_VERIFIED and issues NO session cookie.
   */
  async login(
    payload: { email?: unknown; password?: unknown },
    clientContext?: LoginClientContext | string,
  ): Promise<{ user: User; rawSessionToken: string }> {
    const email = this.validateEmailInput(payload.email);
    if (typeof payload.password !== 'string' || payload.password.length === 0) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Password is required.',
      );
    }
    const password = payload.password;

    const { comboKey } = this.enforceLoginRateLimit(email, clientContext);

    const authRecord = await this.db.repos.users.findAuthByEmail(email);
    if (!authRecord || !authRecord.passwordHash) {
      // Constant-time timing guard to mitigate email enumeration
      await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
      throw new AppHttpException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_CREDENTIALS',
        'Invalid email or password.',
      );
    }

    const passwordMatches = await bcrypt.compare(password, authRecord.passwordHash);
    if (!passwordMatches) {
      throw new AppHttpException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_CREDENTIALS',
        'Invalid email or password.',
      );
    }

    // Mandatory Email Verification Gate (FR-AUTH-01 / FR-AUTH-04)
    if (authRecord.user.status !== 'ACTIVE' || !authRecord.emailVerifiedAt) {
      throw new AppHttpException(
        HttpStatus.FORBIDDEN,
        'EMAIL_NOT_VERIFIED',
        'Please verify your email address before signing in.',
        { email: authRecord.user.email },
      );
    }

    const expiresAtMs = Date.now() + SESSION_TTL_MS;
    const rawSessionToken = createSignedSessionToken({
      userId: authRecord.user.id,
      expiresAtMs,
      passwordHash: authRecord.passwordHash,
    });
    const expiresAt = new Date(expiresAtMs).toISOString();
    await this.db.repos.sessions.create({
      tokenHash: hashToken(rawSessionToken),
      userId: authRecord.user.id,
      expiresAt,
    });

    // Clear (email, ip, device) strike counter on verified sign-in so occasional typos don't accumulate
    this.emailIpDeviceLoginTimestamps.delete(comboKey);

    return { user: authRecord.user, rawSessionToken };
  }

  /**
   * Atomically verifies an EMAIL_VERIFICATION token, activates INVITED -> ACTIVE
   * (inheriting all email-bound groups/expenses/balances), and establishes a 30-day session.
   */
  async verifyEmail(rawTokenInput: unknown): Promise<SessionAuthResult> {
    if (typeof rawTokenInput !== 'string' || rawTokenInput.trim().length < 16) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VERIFICATION_TOKEN_INVALID',
        'Invalid or malformed verification token.',
      );
    }

    const tokenHash = hashToken(rawTokenInput.trim());
    const nowIso = new Date().toISOString();

    const record = await this.db.repos.magicLinks.findByTokenHash(tokenHash);
    if (!record || record.purpose !== 'EMAIL_VERIFICATION') {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VERIFICATION_TOKEN_INVALID',
        'This verification link is invalid.',
      );
    }

    if (record.usedAt !== null) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VERIFICATION_TOKEN_USED',
        'This verification link has already been used.',
        { email: record.email },
      );
    }

    if (record.expiresAt <= nowIso) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VERIFICATION_TOKEN_EXPIRED',
        'This verification link has expired. Request a new verification email to continue.',
        { email: record.email },
      );
    }

    return this.db.transaction(async (repos) => {
      const consumed = await repos.magicLinks.consume(tokenHash, nowIso);
      if (!consumed) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VERIFICATION_TOKEN_USED',
          'This verification link has already been used.',
          { email: record.email },
        );
      }

      const authRecord = await repos.users.findAuthByEmail(record.email);
      if (!authRecord) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VERIFICATION_TOKEN_INVALID',
          'No pending account found for this verification link.',
        );
      }

      let user: User;
      let isNewUser: boolean;

      if (authRecord.user.status === 'INVITED') {
        const activated = await repos.users.activateUser(
          authRecord.user.id,
          authRecord.user.displayName,
          { verifiedAt: nowIso },
        );
        if (!activated) {
          throw new AppHttpException(
            HttpStatus.CONFLICT,
            'ACTIVATION_CONFLICT',
            'Account was already activated. Please sign in with your password.',
          );
        }
        user = activated;
        isNewUser = true;
        await this.logMemberJoinedInInheritedGroups(repos, user);
      } else {
        user = authRecord.user;
        isNewUser = false;
      }

      const expiresAtMs = Date.now() + SESSION_TTL_MS;
      const rawSessionToken = createSignedSessionToken({
        userId: user.id,
        expiresAtMs,
        passwordHash: authRecord.passwordHash,
      });
      const sessionExpiresAt = new Date(expiresAtMs).toISOString();
      await repos.sessions.create({
        tokenHash: hashToken(rawSessionToken),
        userId: user.id,
        expiresAt: sessionExpiresAt,
      });

      return {
        user,
        isNewUser,
        rawSessionToken,
      };
    });
  }

  /**
   * Resends an email verification link if the canonical email has a pending registered
   * account (INVITED with passwordHash). Always returns `{ sent: true, email }` to prevent enumeration.
   */
  async resendVerification(
    rawEmail: unknown,
    clientIp?: string,
  ): Promise<{ sent: true; email: string }> {
    const email = this.validateEmailInput(rawEmail);
    this.enforceEmailActionIpLimit(clientIp);

    const sinceIso = new Date(Date.now() - MAGIC_LINK_RATE_LIMIT_WINDOW_MS).toISOString();
    const recentCount = await this.db.repos.magicLinks.countRecentByEmail(
      email,
      sinceIso,
      'EMAIL_VERIFICATION',
    );
    if (recentCount >= MAGIC_LINK_MAX_PER_WINDOW) {
      throw new RateLimitException(
        'Too many verification emails requested for this address. Please wait 15 minutes and try again.',
      );
    }

    const authRecord = await this.db.repos.users.findAuthByEmail(email);
    if (authRecord && authRecord.user.status === 'INVITED' && authRecord.passwordHash) {
      const rawToken = generateSecureToken();
      const expiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS).toISOString();
      await this.db.repos.magicLinks.create({
        tokenHash: hashToken(rawToken),
        email,
        purpose: 'EMAIL_VERIFICATION',
        expiresAt,
        groupId: null,
      });

      const actionUrl = `${getWebOrigin()}/?verifyToken=${rawToken}`;
      await this.emailProvider.sendEmail({
        to: email,
        subject: 'Verify your SplitWiser email address',
        body: `Click the link below to verify your email address and activate your SplitWiser account. This link expires in 24 hours.\n\n${actionUrl}`,
        actionUrl,
        token: rawToken,
      });
    }

    return { sent: true, email };
  }

  /**
   * Creates a 7-day INVITE link inside an existing transaction or standalone repository context.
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

    const actionUrl = `${getWebOrigin()}/?inviteToken=${rawToken}`;
    return {
      email: canonical,
      rawToken,
      actionUrl,
      expiresAt,
    };
  }

  /**
   * Non-consuming preview of a group INVITE token so the Accept Invite screen can display
   * the target email, pre-filled display name, and group name.
   */
  async previewInvite(rawTokenInput: unknown): Promise<InvitePreviewResult> {
    if (typeof rawTokenInput !== 'string' || rawTokenInput.trim().length < 16) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'INVITE_TOKEN_INVALID',
        'Invalid or malformed invite link.',
      );
    }

    const tokenHash = hashToken(rawTokenInput.trim());
    const nowIso = new Date().toISOString();

    const record = await this.db.repos.magicLinks.findByTokenHash(tokenHash);
    if (!record || record.purpose !== 'INVITE') {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'INVITE_TOKEN_INVALID',
        'This invite link is invalid.',
      );
    }

    if (record.usedAt !== null) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'INVITE_TOKEN_USED',
        'This invite link has already been used.',
        { email: record.email },
      );
    }

    if (record.expiresAt <= nowIso) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'INVITE_TOKEN_EXPIRED',
        'This invite link has expired. You can still create an account using your email address.',
        { email: record.email },
      );
    }

    const [user, group] = await Promise.all([
      this.db.repos.users.findByEmail(record.email),
      record.groupId ? this.db.repos.groups.findById(record.groupId) : Promise.resolve(null),
    ]);

    return {
      email: record.email,
      displayName: user?.displayName ?? deriveDisplayNameFromEmail(record.email),
      groupName: group?.name ?? null,
      groupId: record.groupId,
      alreadyActive: user?.status === 'ACTIVE',
    };
  }

  /**
   * Accepts an INVITE link by setting the user's password (bcrypt), verifying email ownership
   * via the emailed invite token, activating INVITED -> ACTIVE across all invited groups,
   * and creating a 30-day session.
   */
  async acceptInvite(payload: {
    token?: unknown;
    password?: unknown;
    displayName?: unknown;
  }): Promise<SessionAuthResult> {
    if (typeof payload.token !== 'string' || payload.token.trim().length < 16) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'INVITE_TOKEN_INVALID',
        'Invalid or malformed invite token.',
      );
    }
    const password = this.validatePasswordInput(payload.password, 'Password');
    const displayName = this.validateOptionalDisplayName(payload.displayName);

    const tokenHash = hashToken(payload.token.trim());
    const nowIso = new Date().toISOString();

    const record = await this.db.repos.magicLinks.findByTokenHash(tokenHash);
    if (!record || record.purpose !== 'INVITE') {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'INVITE_TOKEN_INVALID',
        'This invite link is invalid.',
      );
    }

    if (record.usedAt !== null) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'INVITE_TOKEN_USED',
        'This invite link has already been used.',
        { email: record.email },
      );
    }

    if (record.expiresAt <= nowIso) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'INVITE_TOKEN_EXPIRED',
        'This invite link has expired. Register with your email address to join.',
        { email: record.email },
      );
    }

    const preCheck = await this.db.repos.users.findAuthByEmail(record.email);
    if (preCheck && preCheck.user.status === 'ACTIVE') {
      throw new AppHttpException(
        HttpStatus.CONFLICT,
        'EMAIL_ALREADY_REGISTERED',
        'This email already has an active account. Please sign in with your password.',
      );
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_COST_ROUNDS);

    return this.db.transaction(async (repos) => {
      const consumed = await repos.magicLinks.consume(tokenHash, nowIso);
      if (!consumed) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'INVITE_TOKEN_USED',
          'This invite link has already been used.',
          { email: record.email },
        );
      }

      const existing = await repos.users.findAuthByEmail(record.email);
      let user: User;

      if (existing && existing.user.status === 'ACTIVE') {
        throw new AppHttpException(
          HttpStatus.CONFLICT,
          'EMAIL_ALREADY_REGISTERED',
          'This email already has an active account. Please sign in with your password.',
        );
      }

      if (existing) {
        const finalName = displayName ?? existing.user.displayName;
        const activated = await repos.users.activateUser(existing.user.id, finalName, {
          passwordHash,
          verifiedAt: nowIso,
        });
        if (!activated) {
          throw new AppHttpException(
            HttpStatus.CONFLICT,
            'ACTIVATION_CONFLICT',
            'Account was already activated. Please sign in.',
          );
        }
        user = activated;
        await this.logMemberJoinedInInheritedGroups(repos, user);
      } else {
        user = await repos.users.createActive({
          email: record.email,
          displayName: displayName ?? deriveDisplayNameFromEmail(record.email),
          passwordHash,
          emailVerifiedAt: nowIso,
        });
      }

      const expiresAtMs = Date.now() + SESSION_TTL_MS;
      const rawSessionToken = createSignedSessionToken({
        userId: user.id,
        expiresAtMs,
        passwordHash,
      });
      const sessionExpiresAt = new Date(expiresAtMs).toISOString();
      await repos.sessions.create({
        tokenHash: hashToken(rawSessionToken),
        userId: user.id,
        expiresAt: sessionExpiresAt,
      });

      return {
        user,
        isNewUser: true,
        groupId: record.groupId,
        rawSessionToken,
      };
    });
  }

  /**
   * Sends a 15-minute single-use PASSWORD_RESET email if an account exists for the canonical
   * email. Always returns `{ sent: true, email }` to prevent account enumeration.
   */
  async forgotPassword(
    rawEmail: unknown,
    clientIp?: string,
  ): Promise<{ sent: true; email: string }> {
    const email = this.validateEmailInput(rawEmail);
    this.enforceEmailActionIpLimit(clientIp);

    // Unconditional per-email rate limit (applies identically to existing AND non-existent emails to prevent enumeration)
    this.enforceSlidingWindow(
      this.forgotPasswordEmailTimestamps,
      email,
      MAGIC_LINK_MAX_PER_WINDOW,
      'Too many password reset requests for this email. Please wait 15 minutes and try again.',
    );

    const sinceIso = new Date(Date.now() - MAGIC_LINK_RATE_LIMIT_WINDOW_MS).toISOString();
    const recentCount = await this.db.repos.magicLinks.countRecentByEmail(
      email,
      sinceIso,
      'PASSWORD_RESET',
    );
    if (recentCount >= MAGIC_LINK_MAX_PER_WINDOW) {
      throw new RateLimitException(
        'Too many password reset requests for this email. Please wait 15 minutes and try again.',
      );
    }

    const authRecord = await this.db.repos.users.findAuthByEmail(email);
    if (authRecord) {
      const rawToken = generateSecureToken();
      const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS).toISOString();
      await this.db.repos.magicLinks.create({
        tokenHash: hashToken(rawToken),
        email,
        purpose: 'PASSWORD_RESET',
        expiresAt,
        groupId: null,
      });

      const actionUrl = `${getWebOrigin()}/?resetToken=${rawToken}`;
      await this.emailProvider.sendEmail({
        to: email,
        subject: 'Reset your SplitWiser password',
        body: `We received a request to reset your SplitWiser password. Click the link below to set a new password. This link expires in 15 minutes and can only be used once.\n\n${actionUrl}`,
        actionUrl,
        token: rawToken,
      });
    }

    return { sent: true, email };
  }

  /**
   * Validates & consumes a PASSWORD_RESET token, updates the user's bcrypt password hash,
   * verifies email ownership if previously INVITED, and revokes ALL existing sessions.
   */
  async resetPassword(payload: {
    token?: unknown;
    newPassword?: unknown;
  }): Promise<{ reset: true; email: string }> {
    if (typeof payload.token !== 'string' || payload.token.trim().length < 16) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'RESET_TOKEN_INVALID',
        'Invalid or malformed password reset token.',
      );
    }
    const newPassword = this.validatePasswordInput(payload.newPassword, 'New password');

    const tokenHash = hashToken(payload.token.trim());
    const nowIso = new Date().toISOString();

    const record = await this.db.repos.magicLinks.findByTokenHash(tokenHash);
    if (!record || record.purpose !== 'PASSWORD_RESET') {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'RESET_TOKEN_INVALID',
        'This password reset link is invalid.',
      );
    }

    if (record.usedAt !== null) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'RESET_TOKEN_USED',
        'This password reset link has already been used.',
        { email: record.email },
      );
    }

    if (record.expiresAt <= nowIso) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'RESET_TOKEN_EXPIRED',
        'This password reset link has expired. Request a new password reset link.',
        { email: record.email },
      );
    }

    const passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST_ROUNDS);

    await this.db.transaction(async (repos) => {
      const consumed = await repos.magicLinks.consume(tokenHash, nowIso);
      if (!consumed) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'RESET_TOKEN_USED',
          'This password reset link has already been used.',
          { email: record.email },
        );
      }

      const existing = await repos.users.findAuthByEmail(record.email);
      if (!existing) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'RESET_TOKEN_INVALID',
          'No account found for this password reset link.',
        );
      }

      const wasInvited = existing.user.status === 'INVITED';
      const updatedUser = await repos.users.resetPasswordAndVerify(
        existing.user.id,
        passwordHash,
        nowIso,
      );

      if (wasInvited && updatedUser) {
        await this.logMemberJoinedInInheritedGroups(repos, updatedUser);
      }

      // Immediately revoke all existing sessions for security
      await repos.sessions.deleteAllForUser(existing.user.id);
    });

    return { reset: true, email: record.email };
  }

  async logout(rawSessionToken: string | null): Promise<void> {
    if (!rawSessionToken) {
      return;
    }
    const tokenHash = hashToken(rawSessionToken);
    const verified = verifySignedSessionToken(rawSessionToken);
    markSessionTokenRevoked(tokenHash, verified?.exp);
    await this.db.repos.sessions.deleteByTokenHash(tokenHash);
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

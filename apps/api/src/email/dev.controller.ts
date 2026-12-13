import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { canonicalizeEmail } from '@splitwiser/shared';
import type { Response } from 'express';
import {
  hashToken,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
} from '../common/constants.js';
import { AppHttpException } from '../common/exceptions.js';
import { createSignedSessionToken } from '../common/session-token.js';
import { DATABASE_PROVIDER, type IDatabaseProvider } from '../database/index.js';
import { EMAIL_PROVIDER, type IEmailProvider } from './email.interface.js';

@Controller('dev')
export class DevController {
  constructor(
    @Inject(EMAIL_PROVIDER)
    private readonly emailProvider: IEmailProvider,
    @Inject(DATABASE_PROVIDER)
    private readonly db: IDatabaseProvider,
  ) {}

  private assertDevMode(): void {
    if (process.env.NODE_ENV === 'production') {
      throw new AppHttpException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Not found.');
    }
  }

  @Get('inbox')
  getInbox(@Query('email') email?: string) {
    this.assertDevMode();
    return {
      messages: this.emailProvider.listInbox(email),
    };
  }

  @Delete('inbox')
  clearInbox() {
    this.assertDevMode();
    this.emailProvider.clearInbox();
    return { cleared: true };
  }

  @Post('demo-login')
  @HttpCode(HttpStatus.OK)
  async demoLogin(
    @Body() body: { email?: unknown },
    @Res({ passthrough: true }) res: Response,
  ) {
    this.assertDevMode();

    if (typeof body?.email !== 'string' || body.email.trim().length === 0) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'A valid email is required for demo login.',
      );
    }

    const canonical = canonicalizeEmail(body.email);
    const authRecord = await this.db.repos.users.findAuthByEmail(canonical);
    if (!authRecord) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        'USER_NOT_FOUND',
        `No user found for ${canonical}.`,
      );
    }
    const { user, passwordHash } = authRecord;
    if (user.status !== 'ACTIVE') {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'USER_NOT_ACTIVE',
        `${canonical} hasn't set up their account yet. Open their invite link—or sign up and verify that email—to join their groups.`,
      );
    }

    const expiresAtMs = Date.now() + SESSION_TTL_MS;
    const rawSessionToken = createSignedSessionToken({
      userId: user.id,
      expiresAtMs,
      passwordHash,
    });
    const expiresAt = new Date(expiresAtMs).toISOString();
    await this.db.repos.sessions.create({
      tokenHash: hashToken(rawSessionToken),
      userId: user.id,
      expiresAt,
    });

    res.cookie(SESSION_COOKIE_NAME, rawSessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
      path: '/',
      maxAge: SESSION_TTL_MS,
    });

    return { user };
  }
}

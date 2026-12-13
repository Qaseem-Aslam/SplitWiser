import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { User } from '@splitwiser/shared';
import type { Request, Response } from 'express';
import { AuthGuard, extractSessionToken } from '../common/auth.guard.js';
import {
  DEVICE_COOKIE_NAME,
  DEVICE_COOKIE_TTL_MS,
  generateSecureToken,
  hashToken,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
} from '../common/constants.js';
import { CurrentUser } from '../common/current-user.decorator.js';
import { AuthService } from './auth.service.js';

const DEVICE_COOKIE_REGEX = /^[A-Za-z0-9_-]{16,128}$/;
const DEVICE_HEADER_REGEX = /^[A-Za-z0-9_-]{6,128}$/;

function resolveClientIp(req: Request): string {
  return (
    (typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
      : undefined) ||
    req.ip ||
    req.socket?.remoteAddress ||
    'unknown'
  );
}

function resolveClientContext(
  req: Request,
  res: Response,
): { clientIp: string; deviceId: string } {
  const clientIp = resolveClientIp(req);

  const cookies = req.cookies as Record<string, unknown> | undefined;
  const cookieVal = cookies?.[DEVICE_COOKIE_NAME];
  if (typeof cookieVal === 'string' && DEVICE_COOKIE_REGEX.test(cookieVal)) {
    return { clientIp, deviceId: `dev:${cookieVal}` };
  }

  const rawHeader = req.headers['x-device-id'];
  const headerVal = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (typeof headerVal === 'string' && DEVICE_HEADER_REGEX.test(headerVal.trim())) {
    return { clientIp, deviceId: `hdr:${hashToken(headerVal.trim()).slice(0, 32)}` };
  }

  // Issue persistent HttpOnly device cookie so browsers/PWAs retain a stable device ID
  // across subsequent attempts (even if this login attempt fails with 401/403/429).
  res.cookie(DEVICE_COOKIE_NAME, generateSecureToken(), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: DEVICE_COOKIE_TTL_MS,
  });

  const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
  const acceptLang =
    typeof req.headers['accept-language'] === 'string' ? req.headers['accept-language'] : '';
  return {
    clientIp,
    deviceId: `fp:${hashToken(`${ua}|${acceptLang}`).slice(0, 32)}`,
  };
}

function setSessionCookie(res: Response, rawSessionToken: string): void {
  res.cookie(SESSION_COOKIE_NAME, rawSessionToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_MS,
  });
}

function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  });
}

@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly authService: AuthService) {}

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  async register(
    @Body() body: { email?: unknown; password?: unknown; displayName?: unknown },
    @Req() req: Request,
  ) {
    return this.authService.register(body ?? {}, resolveClientIp(req));
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() body: { email?: unknown; password?: unknown },
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = resolveClientContext(req, res);
    const result = await this.authService.login(body ?? {}, ctx);
    setSessionCookie(res, result.rawSessionToken);
    return { user: result.user };
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  async verifyEmail(
    @Body() body: { token?: unknown },
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.verifyEmail(body?.token);
    setSessionCookie(res, result.rawSessionToken);
    return {
      verified: true,
      user: result.user,
      isNewUser: result.isNewUser,
    };
  }

  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  async resendVerification(@Body() body: { email?: unknown }, @Req() req: Request) {
    return this.authService.resendVerification(body?.email, resolveClientIp(req));
  }

  @Get('invite-preview')
  async previewInvite(@Query('token') token?: string) {
    return this.authService.previewInvite(token);
  }

  @Post('accept-invite')
  @HttpCode(HttpStatus.OK)
  async acceptInvite(
    @Body() body: { token?: unknown; password?: unknown; displayName?: unknown },
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.acceptInvite(body ?? {});
    setSessionCookie(res, result.rawSessionToken);
    return {
      user: result.user,
      isNewUser: result.isNewUser,
      ...(result.groupId ? { groupId: result.groupId } : {}),
    };
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  async forgotPassword(@Body() body: { email?: unknown }, @Req() req: Request) {
    return this.authService.forgotPassword(body?.email, resolveClientIp(req));
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  async resetPassword(
    @Body() body: { token?: unknown; newPassword?: unknown },
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.resetPassword(body ?? {});
    clearSessionCookie(res);
    return result;
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const rawToken = extractSessionToken(req);
    await this.authService.logout(rawToken);
    clearSessionCookie(res);
    return { loggedOut: true };
  }

  @Get('me')
  @UseGuards(AuthGuard)
  getMe(@CurrentUser() user: User) {
    return { user };
  }

  @Patch('me')
  @UseGuards(AuthGuard)
  async updateMe(
    @CurrentUser() user: User,
    @Body() body: { displayName?: unknown },
  ) {
    const updated = await this.authService.updateDisplayName(user.id, body?.displayName);
    return { user: updated };
  }
}

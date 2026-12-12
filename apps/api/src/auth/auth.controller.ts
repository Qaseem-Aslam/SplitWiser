import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { User } from '@splitwiser/shared';
import type { Request, Response } from 'express';
import { AuthGuard, extractSessionToken } from '../common/auth.guard.js';
import { SESSION_COOKIE_NAME, SESSION_TTL_MS } from '../common/constants.js';
import { CurrentUser } from '../common/current-user.decorator.js';
import { AuthService } from './auth.service.js';

@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly authService: AuthService) {}

  @Post('magic-link')
  @HttpCode(HttpStatus.OK)
  async requestMagicLink(@Body() body: { email?: unknown }, @Req() req: Request) {
    const clientIp =
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
        : undefined) ||
      req.ip ||
      req.socket?.remoteAddress ||
      'unknown';
    return this.authService.requestMagicLink(body?.email, clientIp);
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  async verifyMagicLink(
    @Body() body: { token?: unknown },
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.verifyMagicLink(body?.token);

    res.cookie(SESSION_COOKIE_NAME, result.rawSessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: SESSION_TTL_MS,
    });

    return {
      user: result.user,
      isNewUser: result.isNewUser,
      ...(result.groupId ? { groupId: result.groupId } : {}),
    };
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const rawToken = extractSessionToken(req);
    await this.authService.logout(rawToken);
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
    });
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

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { REFRESH_COOKIE_NAME, REFRESH_COOKIE_PATH } from './auth.constants.js';
import { AuthService } from './auth.service.js';
import type { AuthenticatedUser, RequestContext } from './auth.types.js';
import { CurrentUser } from './current-user.decorator.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  private readonly secureCookie: boolean;

  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {
    const configured = this.config.get<boolean>('AUTH_COOKIE_SECURE');
    this.secureCookie = configured ?? this.config.get<string>('NODE_ENV') === 'production';
  }

  @Post('login')
  @HttpCode(200)
  // Per-IP ceiling; the per-account lockout in AuthService is the primary control.
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Authenticate with email and password' })
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const issued = await this.auth.login(dto, this.context(request));
    this.setRefreshCookie(response, issued.refreshToken, issued.refreshExpiresAt);

    return {
      accessToken: issued.accessToken,
      expiresIn: issued.expiresIn,
      user: issued.user,
    };
  }

  @Post('refresh')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiCookieAuth('refreshToken')
  @ApiOperation({ summary: 'Rotate the refresh session and issue a new access token' })
  async refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const issued = await this.auth.refresh(this.refreshToken(request), this.context(request));
    this.setRefreshCookie(response, issued.refreshToken, issued.refreshExpiresAt);

    return {
      accessToken: issued.accessToken,
      expiresIn: issued.expiresIn,
      user: issued.user,
    };
  }

  @Post('logout')
  @HttpCode(200)
  @ApiCookieAuth('refreshToken')
  @ApiOperation({ summary: 'Revoke the current refresh session' })
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const result = await this.auth.logout(this.refreshToken(request));
    this.clearRefreshCookie(response);

    return result;
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Read the authenticated user' })
  me(@CurrentUser() user: AuthenticatedUser) {
    return this.auth.getMe(user.id);
  }

  @Post('change-password')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Change the password and revoke every session' })
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.changePassword(user.id, dto, this.context(request));
    this.clearRefreshCookie(response);

    return result;
  }

  @Get('sessions')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List active sessions for the current user' })
  sessions(@CurrentUser() user: AuthenticatedUser) {
    return this.auth.listSessions(user.id, user.sessionId);
  }

  @Delete('sessions/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke one of the current user sessions' })
  async revokeSession(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.revokeSession(
      user.id,
      id,
      user.sessionId,
      this.context(request),
    );

    if (result.current) {
      this.clearRefreshCookie(response);
    }

    return result;
  }

  @Delete('sessions')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke every other session for the current user' })
  revokeOtherSessions(@CurrentUser() user: AuthenticatedUser, @Req() request: Request) {
    return this.auth.revokeOtherSessions(user.id, user.sessionId, this.context(request));
  }

  private context(request: Request): RequestContext {
    return {
      ipAddress: request.ip,
      userAgent: request.headers['user-agent'],
    };
  }

  private refreshToken(request: Request): string | undefined {
    const cookies = request.cookies as Record<string, string | undefined> | undefined;

    return cookies?.[REFRESH_COOKIE_NAME];
  }

  private setRefreshCookie(response: Response, token: string, expiresAt: Date): void {
    response.cookie(REFRESH_COOKIE_NAME, token, {
      ...this.cookieOptions(),
      expires: expiresAt,
    });
  }

  private clearRefreshCookie(response: Response): void {
    response.clearCookie(REFRESH_COOKIE_NAME, this.cookieOptions());
  }

  private cookieOptions() {
    return {
      httpOnly: true,
      secure: this.secureCookie,
      sameSite: 'strict' as const,
      path: REFRESH_COOKIE_PATH,
    };
  }
}

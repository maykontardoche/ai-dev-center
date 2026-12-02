import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Post, Query, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { DevLoginSchema, type DevLoginInput } from '@adc/contracts';
import { config } from '../../config';
import { type AuthedRequest, CurrentUser, Public, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma.service';
import type { User } from '@adc/database';
import { AuthService } from './auth.service';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  @Public()
  @Get('providers')
  providers() {
    return {
      devLogin: config.AUTH_DEV_LOGIN && !config.isProduction,
      oidc: config.oidcEnabled,
      oidcIssuerHost: config.oidcEnabled ? new URL(config.OIDC_ISSUER).host : null,
    };
  }

  /** Login de desenvolvimento (spec: POST /auth/session). Desabilitado em produção. */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post(['session', 'dev-login'])
  @HttpCode(200)
  async devLogin(@Body(new ZodPipe(DevLoginSchema)) body: DevLoginInput, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const user = await this.auth.devLogin(body.email, body.name);
    await this.auth.createSession(user, req, res, 'dev');
    return { ok: true };
  }

  @Public()
  @Get('oidc/login')
  async oidcLogin(@Query('returnTo') returnTo: string | undefined, @Res() res: Response) {
    const url = await this.auth.startOidc(res, returnTo ?? '/');
    res.redirect(url);
  }

  @Public()
  @Get('oidc/callback')
  async oidcCallback(@Req() req: Request, @Res() res: Response) {
    try {
      const returnTo = await this.auth.finishOidc(req, res);
      res.redirect(new URL(returnTo, config.WEB_ORIGIN).toString());
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Falha no login';
      res.redirect(`${config.WEB_ORIGIN}/login?error=${encodeURIComponent(message)}`);
    }
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.sessionId, req.user.id, req, res);
    return { ok: true };
  }

  @Get('sessions')
  async sessions(@CurrentUser() user: User, @Req() req: AuthedRequest) {
    const rows = await this.prisma.userSession.findMany({
      where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { lastUsedAt: 'desc' },
      select: { id: true, userAgent: true, ipAddress: true, createdAt: true, lastUsedAt: true, expiresAt: true },
    });
    return rows.map((r) => ({ ...r, current: r.id === req.sessionId }));
  }

  @Delete('sessions/:id')
  async revoke(@CurrentUser() user: User, @Param('id') id: string) {
    if (!(await this.auth.revokeSession(id, user.id))) throw new NotFoundException();
    return { ok: true };
  }
}

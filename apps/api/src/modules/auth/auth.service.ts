import { ForbiddenException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import type { User } from '@adc/database';
import { generateToken, hashToken } from '@adc/security';
import { config } from '../../config';
import { AuditService } from '../../common/audit.service';
import { clientIp } from '../../common/http';
import { PrismaService } from '../../common/prisma.service';
import { RealtimeService } from '../../common/realtime.service';

type OidcModule = typeof import('openid-client');

interface OidcState {
  state: string;
  nonce: string;
  verifier: string;
  returnTo: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger('Auth');
  private oidcConfigPromise: Promise<{ client: OidcModule; cfg: import('openid-client').Configuration }> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  // ---------------- Sessões ----------------

  async createSession(user: User, req: Request, res: Response, method: string): Promise<void> {
    if (user.status !== 'ACTIVE') throw new ForbiddenException('Usuário bloqueado. Procure o administrador.');
    const token = generateToken('adcs');
    const expiresAt = new Date(Date.now() + config.SESSION_TTL_HOURS * 3600_000);
    await this.prisma.userSession.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(token),
        userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300),
        ipAddress: clientIp(req),
        expiresAt,
      },
    });
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    res.cookie(config.sessionCookie, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.COOKIE_SECURE,
      path: '/',
      expires: expiresAt,
    });
    await this.audit.log({ actorId: user.id, action: 'auth.login', resourceType: 'user', resourceId: user.id, ipAddress: clientIp(req), metadata: { method } });
  }

  async validateToken(token: string | undefined) {
    if (!token || token.length > 200) return null;
    const session = await this.prisma.userSession.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
    if (!session || session.revokedAt || session.expiresAt < new Date() || session.user.status !== 'ACTIVE') return null;
    if (Date.now() - session.lastUsedAt.getTime() > 60_000) {
      await this.prisma.userSession.update({ where: { id: session.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
    }
    return session;
  }

  async logout(sessionId: string, userId: string, req: Request, res: Response) {
    await this.prisma.userSession.updateMany({ where: { id: sessionId, userId }, data: { revokedAt: new Date() } });
    res.clearCookie(config.sessionCookie, { path: '/' });
    this.realtime.disconnectWebSession(sessionId);
    await this.audit.log({ actorId: userId, action: 'auth.logout', resourceType: 'session', resourceId: sessionId, ipAddress: clientIp(req) });
  }

  async revokeSession(sessionId: string, userId: string) {
    const r = await this.prisma.userSession.updateMany({ where: { id: sessionId, userId, revokedAt: null }, data: { revokedAt: new Date() } });
    this.realtime.disconnectWebSession(sessionId);
    await this.audit.log({ actorId: userId, action: 'auth.session_revoked', resourceType: 'session', resourceId: sessionId });
    return r.count > 0;
  }

  async revokeAllForUser(userId: string, actorId: string) {
    await this.prisma.userSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    this.realtime.disconnectUserWeb(userId);
    await this.audit.log({ actorId, action: 'auth.sessions_revoked_all', resourceType: 'user', resourceId: userId });
  }

  // ---------------- Usuários ----------------

  private async upsertIdentity(input: { email: string; name: string; externalId: string | null; provider: string }): Promise<User> {
    const email = input.email.trim().toLowerCase();
    const domain = email.split('@')[1] ?? '';
    if (config.allowedEmailDomains.length && !config.allowedEmailDomains.includes(domain)) {
      await this.audit.log({ action: 'auth.login_denied', resourceType: 'user', outcome: 'denied', metadata: { reason: 'domain', domain } });
      throw new ForbiddenException('Domínio de e-mail não autorizado para esta plataforma.');
    }
    const existing =
      (input.externalId && (await this.prisma.user.findUnique({ where: { externalIdentityId: input.externalId } }))) ||
      (await this.prisma.user.findUnique({ where: { email } }));
    if (existing) {
      return this.prisma.user.update({
        where: { id: existing.id },
        data: { name: input.name || existing.name, externalIdentityId: existing.externalIdentityId ?? input.externalId, identityProvider: input.provider },
      });
    }
    const isFirst = (await this.prisma.user.count()) === 0;
    const user = await this.prisma.user.create({
      data: {
        email,
        name: input.name || email.split('@')[0],
        externalIdentityId: input.externalId,
        identityProvider: input.provider,
        role: isFirst ? 'ADMIN' : 'DEVELOPER',
        settings: { autoSelectAgent: false, defaultMode: 'HYBRID', onboardingCompleted: false },
      },
    });
    await this.audit.log({ actorId: user.id, action: 'user.created', resourceType: 'user', resourceId: user.id, metadata: { provider: input.provider, role: user.role } });
    return user;
  }

  async devLogin(email: string, name: string): Promise<User> {
    if (!config.AUTH_DEV_LOGIN || config.isProduction) throw new ForbiddenException('Login de desenvolvimento desabilitado.');
    return this.upsertIdentity({ email, name, externalId: null, provider: 'dev' });
  }

  // ---------------- OIDC (Entra ID / Google / Keycloak) ----------------

  private async oidc() {
    if (!config.oidcEnabled) throw new ForbiddenException('OIDC não configurado.');
    if (!this.oidcConfigPromise) {
      this.oidcConfigPromise = (async () => {
        const client: OidcModule = await import('openid-client');
        const cfg = await client.discovery(new URL(config.OIDC_ISSUER), config.OIDC_CLIENT_ID, config.OIDC_CLIENT_SECRET || undefined);
        return { client, cfg };
      })().catch((err) => {
        this.oidcConfigPromise = null;
        throw err;
      });
    }
    return this.oidcConfigPromise;
  }

  async startOidc(res: Response, returnTo: string): Promise<string> {
    const { client, cfg } = await this.oidc();
    const verifier = client.randomPKCECodeVerifier();
    const challenge = await client.calculatePKCECodeChallenge(verifier);
    const state: OidcState = {
      state: randomBytes(16).toString('base64url'),
      nonce: randomBytes(16).toString('base64url'),
      verifier,
      returnTo: returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/',
    };
    res.cookie(config.oidcCookie, JSON.stringify(state), {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.COOKIE_SECURE,
      signed: true,
      maxAge: 10 * 60_000,
      path: '/api/v1/auth/oidc',
    });
    return client
      .buildAuthorizationUrl(cfg, {
        redirect_uri: config.OIDC_REDIRECT_URI,
        scope: config.OIDC_SCOPES,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state: state.state,
        nonce: state.nonce,
      })
      .toString();
  }

  async finishOidc(req: Request, res: Response): Promise<string> {
    const raw = (req.signedCookies as Record<string, string | false> | undefined)?.[config.oidcCookie];
    res.clearCookie(config.oidcCookie, { path: '/api/v1/auth/oidc' });
    if (!raw) throw new UnauthorizedException('Estado OIDC ausente ou expirado. Tente novamente.');
    const state = JSON.parse(raw) as OidcState;
    const { client, cfg } = await this.oidc();
    const currentUrl = new URL(req.originalUrl, config.OIDC_REDIRECT_URI);
    try {
      const tokens = await client.authorizationCodeGrant(cfg, currentUrl, {
        pkceCodeVerifier: state.verifier,
        expectedState: state.state,
        expectedNonce: state.nonce,
      });
      const claims = tokens.claims();
      if (!claims) throw new Error('ID token sem claims');
      const email = String(claims.email ?? claims.preferred_username ?? claims.upn ?? '');
      if (!email.includes('@')) throw new Error('Provedor não retornou e-mail');
      const user = await this.upsertIdentity({
        email,
        name: String(claims.name ?? email),
        externalId: `${claims.iss}|${claims.sub}`,
        provider: new URL(String(claims.iss)).host,
      });
      await this.createSession(user, req, res, 'oidc');
      return state.returnTo;
    } catch (err) {
      this.logger.warn(`Falha no callback OIDC: ${String(err)}`);
      await this.audit.log({ action: 'auth.login_failed', resourceType: 'user', outcome: 'failure', ipAddress: clientIp(req), metadata: { method: 'oidc', error: String(err).slice(0, 300) } });
      if (err instanceof ForbiddenException) throw err;
      throw new UnauthorizedException('Não foi possível concluir o login corporativo.');
    }
  }
}

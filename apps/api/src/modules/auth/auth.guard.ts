import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@adc/database';
import { config } from '../../config';
import { type AuthedRequest, PUBLIC_KEY, ROLES_KEY } from '../../common/http';
import { AuthService } from './auth.service';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Guard global: sessão por cookie httpOnly (token opaco, hash no banco, revogável),
 * proteção CSRF por cabeçalho customizado e RBAC. Autorização é SEMPRE aplicada no
 * backend — esconder botões na interface não é controle de segurança (spec 9).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!SAFE_METHODS.has(req.method) && req.headers['x-adc-client'] !== 'web') {
      // Cabeçalho customizado força preflight CORS — bloqueia CSRF de outras origens.
      throw new ForbiddenException('Requisição sem cabeçalho de cliente (proteção CSRF).');
    }
    const token = (req.cookies as Record<string, string> | undefined)?.[config.sessionCookie];
    const session = await this.auth.validateToken(token);
    if (!session) throw new UnauthorizedException('Sessão inválida ou expirada.');
    req.user = session.user;
    req.sessionId = session.id;

    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (roles?.length && !roles.includes(session.user.role)) {
      throw new ForbiddenException('Seu papel não permite esta operação.');
    }
    return true;
  }
}

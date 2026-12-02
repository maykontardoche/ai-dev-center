import { Body, Controller, ForbiddenException, Get, NotFoundException, Param, Patch, Put, Query } from '@nestjs/common';
import { AdminUpdateUserSchema, OrgPolicySchema, type OrgPolicy, ServerToDeviceEvents } from '@adc/contracts';
import type { Prisma, Role, User, UserStatus } from '@adc/database';
import { config } from '../../config';
import { AuditService } from '../../common/audit.service';
import { CurrentUser, Roles, ZodPipe } from '../../common/http';
import { PolicyService } from '../../common/policy.service';
import { PrismaService } from '../../common/prisma.service';
import { RealtimeService } from '../../common/realtime.service';
import { AuthService } from '../auth/auth.service';
import { DevicesService } from '../devices/devices.service';
import { NexusService } from '../nexus/nexus.service';

const startedAt = Date.now();

/**
 * Administração (spec 10). Administradores veem METADADOS operacionais — nunca conteúdo
 * de projetos, saídas de terminal ou credenciais dos colaboradores.
 */
@Controller('admin')
@Roles('ADMIN')
export class AdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly policy: PolicyService,
    private readonly realtime: RealtimeService,
    private readonly devices: DevicesService,
    private readonly auth: AuthService,
    private readonly nexus: NexusService,
  ) {}

  @Get('users')
  async users() {
    const users = await this.prisma.user.findMany({
      orderBy: { createdAt: 'asc' },
      include: { _count: { select: { devices: { where: { status: { not: 'REVOKED' } } }, missions: true } } },
    });
    return users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      status: u.status,
      identityProvider: u.identityProvider,
      lastLoginAt: u.lastLoginAt,
      createdAt: u.createdAt,
      deviceCount: u._count.devices,
      missionCount: u._count.missions,
    }));
  }

  @Patch('users/:id')
  async updateUser(@CurrentUser() admin: User, @Param('id') id: string, @Body(new ZodPipe(AdminUpdateUserSchema)) body: { role?: Role; status?: UserStatus }) {
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new NotFoundException();
    if (target.id === admin.id && (body.status === 'BLOCKED' || (body.role && body.role !== 'ADMIN'))) {
      throw new ForbiddenException('Você não pode bloquear ou rebaixar a si mesmo.');
    }
    if (target.role === 'ADMIN' && body.role && body.role !== 'ADMIN') {
      const admins = await this.prisma.user.count({ where: { role: 'ADMIN', status: 'ACTIVE' } });
      if (admins <= 1) throw new ForbiddenException('É necessário manter pelo menos um administrador ativo.');
    }
    const updated = await this.prisma.user.update({ where: { id }, data: body });
    if (body.status === 'BLOCKED') {
      // Desativação imediata (spec 9): encerra sessões web e desconecta dispositivos.
      await this.auth.revokeAllForUser(id, admin.id);
      const devices = await this.prisma.device.findMany({ where: { userId: id, status: { not: 'REVOKED' } } });
      for (const d of devices) this.realtime.disconnectDevice(d.id, ServerToDeviceEvents.revoked, { reason: 'Usuário bloqueado.' });
    }
    await this.audit.log({ actorId: admin.id, action: 'admin.user_updated', resourceType: 'user', resourceId: id, metadata: { ...body, previousRole: target.role, previousStatus: target.status } });
    return updated;
  }

  @Get('devices')
  async listDevices() {
    const devices = await this.prisma.device.findMany({
      orderBy: { createdAt: 'desc' },
      include: { agents: true, user: { select: { id: true, name: true, email: true } }, _count: { select: { projects: { where: { removedAt: null } } } } },
    });
    return devices.map((d) => this.devices.view(d));
  }

  @Get('policy')
  getPolicy() {
    return this.policy.get();
  }

  @Put('policy')
  async setPolicy(@CurrentUser() admin: User, @Body(new ZodPipe(OrgPolicySchema)) body: OrgPolicy) {
    const before = await this.policy.get();
    const updated = await this.policy.update(body, admin.id);
    await this.audit.log({ actorId: admin.id, action: 'admin.policy_updated', resourceType: 'policy', resourceId: 'default', metadata: { before, after: updated } });
    const devices = await this.prisma.device.findMany({ where: { status: 'ONLINE' }, select: { id: true } });
    for (const d of devices) this.realtime.toDevice(d.id, ServerToDeviceEvents.policyUpdate, updated);
    return updated;
  }

  @Get('health')
  async health() {
    const dbStart = Date.now();
    const db = await this.prisma.$queryRaw`SELECT 1`.then(() => 'up').catch(() => 'down');
    const dbLatencyMs = Date.now() - dbStart;
    const queue = await this.nexus.queueHealth();
    const [activeTasks, pendingApprovals, activeSessions] = await Promise.all([
      this.prisma.task.count({ where: { status: { in: ['QUEUED', 'RUNNING', 'IN_REVIEW', 'TESTING'] } } }),
      this.prisma.approval.count({ where: { status: 'PENDING' } }),
      this.prisma.agentSession.count({ where: { status: 'ACTIVE' } }),
    ]);
    return {
      version: config.version,
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      services: {
        api: { status: 'up' },
        database: { status: db, latencyMs: dbLatencyMs },
        redis: { status: queue.redis, latencyMs: queue.latencyMs },
        queue: { status: queue.queue ? 'up' : 'down', counts: queue.queue },
      },
      onlineDevices: this.realtime.onlineDeviceCount(),
      activeTasks,
      pendingApprovals,
      activeSessions,
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    };
  }

  @Get('stats')
  async stats(@Query('days') daysRaw?: string) {
    const days = Math.min(Math.max(Number(daysRaw) || 14, 1), 90);
    const since = new Date(Date.now() - days * 86_400_000);
    const [users, devices, missionsByStatus, tasksByAgent, tasks] = await Promise.all([
      this.prisma.user.count({ where: { status: 'ACTIVE' } }),
      this.prisma.device.count({ where: { status: { not: 'REVOKED' } } }),
      this.prisma.mission.groupBy({ by: ['status'], where: { createdAt: { gte: since } }, _count: true }),
      this.prisma.task.groupBy({ by: ['selectedAgent', 'status'], where: { createdAt: { gte: since }, kind: { not: 'PLAN' } }, _count: true }),
      this.prisma.task.findMany({ where: { createdAt: { gte: since }, kind: { not: 'PLAN' } }, select: { createdAt: true, status: true, durationMs: true } }),
    ]);
    const daily = new Map<string, { date: string; completed: number; failed: number; total: number }>();
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
      daily.set(d, { date: d, completed: 0, failed: 0, total: 0 });
    }
    for (const t of tasks) {
      const row = daily.get(t.createdAt.toISOString().slice(0, 10));
      if (!row) continue;
      row.total++;
      if (t.status === 'COMPLETED') row.completed++;
      if (t.status === 'FAILED') row.failed++;
    }
    const finished = tasks.filter((t) => t.status === 'COMPLETED' || t.status === 'FAILED');
    const durations = tasks.filter((t) => t.durationMs).map((t) => t.durationMs!);
    return {
      users,
      devices,
      onlineDevices: this.realtime.onlineDeviceCount(),
      missionsByStatus: missionsByStatus.map((m) => ({ status: m.status, count: m._count })),
      tasksByAgent: tasksByAgent.map((t) => ({ agent: t.selectedAgent, status: t.status, count: t._count })),
      successRate: finished.length ? finished.filter((t) => t.status === 'COMPLETED').length / finished.length : null,
      avgDurationMs: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null,
      daily: [...daily.values()],
    };
  }
}

@Controller('audit')
@Roles('ADMIN', 'AUDITOR', 'DEVELOPER')
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  /** Administradores e auditores veem tudo; desenvolvedores apenas os próprios registros. */
  @Get()
  async list(
    @CurrentUser() user: User,
    @Query('action') action?: string,
    @Query('actorId') actorId?: string,
    @Query('outcome') outcome?: string,
    @Query('cursor') cursor?: string,
    @Query('take') takeRaw?: string,
  ) {
    const take = Math.min(Number(takeRaw) || 50, 200);
    const where: Prisma.AuditLogWhereInput = {};
    if (user.role === 'DEVELOPER') where.actorId = user.id;
    else if (actorId) where.actorId = actorId;
    if (action) where.action = { contains: action };
    if (outcome) where.outcome = outcome;
    const rows = await this.prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: take + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const actorIds = [...new Set(rows.map((r) => r.actorId).filter((x): x is string => Boolean(x)))];
    const actors = await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, email: true } });
    const byId = new Map(actors.map((a) => [a.id, a]));
    const items = rows.slice(0, take).map((r) => ({ ...r, actor: r.actorId ? byId.get(r.actorId) ?? null : null }));
    return { items, nextCursor: rows.length > take ? rows[take - 1].id : null };
  }
}

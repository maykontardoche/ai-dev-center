import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { type CreateSessionInput, ServerToDeviceEvents, WebEvents } from '@adc/contracts';
import type { User } from '@adc/database';
import { AuditService } from '../../common/audit.service';
import { PolicyService } from '../../common/policy.service';
import { PrismaService } from '../../common/prisma.service';
import { RealtimeService } from '../../common/realtime.service';

const AGENT_PROFILES: Record<string, string> = { 'claude-code': 'claude-code', codex: 'codex', copilot: 'copilot', gemini: 'gemini', cursor: 'cursor' };

/**
 * Sessões de terminal (spec 7 e 10). O servidor apenas retransmite bytes entre o painel e o
 * Desktop Agent; o conteúdo do terminal NÃO é persistido no backend (privacidade).
 */
@Injectable()
export class SessionsService {
  /** Cache sessionId → dono/dispositivo (evita consulta ao banco a cada byte de terminal). */
  private readonly routeCache = new Map<string, { userId: string; deviceId: string; active: boolean; at: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditService,
    private readonly policy: PolicyService,
  ) {}

  async resolve(sessionId: string) {
    const cached = this.routeCache.get(sessionId);
    if (cached && Date.now() - cached.at < 30_000) return cached;
    const s = await this.prisma.agentSession.findUnique({ where: { id: sessionId }, select: { userId: true, deviceId: true, status: true } });
    if (!s) return null;
    const entry = { userId: s.userId, deviceId: s.deviceId, active: s.status === 'ACTIVE' || s.status === 'STARTING', at: Date.now() };
    this.routeCache.set(sessionId, entry);
    return entry;
  }

  private invalidate(sessionId: string) {
    this.routeCache.delete(sessionId);
  }

  list(user: User) {
    return this.prisma.agentSession.findMany({
      where: { userId: user.id },
      orderBy: { startedAt: 'desc' },
      take: 50,
      include: { project: { select: { id: true, name: true } }, device: { select: { id: true, name: true } } },
    });
  }

  async open(user: User, dto: CreateSessionInput) {
    const policy = await this.policy.get();
    if (!policy.allowRemoteTerminal) throw new ForbiddenException('Terminal remoto desabilitado pela política da empresa.');
    const project = await this.prisma.project.findFirst({ where: { id: dto.projectId, userId: user.id, deviceId: dto.deviceId, removedAt: null } });
    if (!project) throw new NotFoundException('Projeto não encontrado neste dispositivo.');
    const device = await this.prisma.device.findFirst({ where: { id: dto.deviceId, userId: user.id, status: { not: 'REVOKED' } } });
    if (!device) throw new NotFoundException('Dispositivo não encontrado.');
    if (!this.realtime.isDeviceOnline(device.id)) throw new ServiceUnavailableException('Dispositivo offline.');
    const agentType = AGENT_PROFILES[dto.shell] ?? null;
    if (agentType && !policy.allowedAgents.includes(agentType as never)) throw new ForbiddenException('Agente não permitido pela política.');

    const session = await this.prisma.agentSession.create({
      data: { userId: user.id, deviceId: device.id, projectId: project.id, shell: dto.shell, agentType, status: 'STARTING' },
    });
    const ack = await this.realtime.toDeviceWithAck(device.id, ServerToDeviceEvents.sessionOpen, {
      sessionId: session.id,
      projectId: project.id,
      shell: dto.shell,
      cols: dto.cols,
      rows: dto.rows,
    });
    if (!ack.ok) {
      await this.prisma.agentSession.update({ where: { id: session.id }, data: { status: 'FAILED', endedAt: new Date() } });
      await this.audit.log({ actorId: user.id, deviceId: device.id, action: 'session.open_denied', resourceType: 'session', resourceId: session.id, outcome: 'denied', metadata: { reason: ack.error, shell: dto.shell } });
      throw new ConflictException(`O Desktop Agent recusou a sessão: ${ack.error}`);
    }
    const pid = (ack.data as { pid?: number } | undefined)?.pid ?? null;
    const updated = await this.prisma.agentSession.update({ where: { id: session.id }, data: { status: 'ACTIVE', processId: pid } });
    this.invalidate(session.id);
    await this.audit.log({ actorId: user.id, deviceId: device.id, action: 'session.opened', resourceType: 'session', resourceId: session.id, metadata: { shell: dto.shell, projectId: project.id } });
    return updated;
  }

  async getOwnedActive(userId: string, sessionId: string) {
    const s = await this.prisma.agentSession.findFirst({ where: { id: sessionId, userId } });
    if (!s) throw new NotFoundException('Sessão não encontrada.');
    return s;
  }

  async stop(user: User, sessionId: string) {
    const s = await this.getOwnedActive(user.id, sessionId);
    if (s.status === 'CLOSED' || s.status === 'FAILED') throw new BadRequestException('Sessão já encerrada.');
    this.realtime.toDevice(s.deviceId, ServerToDeviceEvents.sessionClose, { sessionId });
    await this.prisma.agentSession.update({ where: { id: sessionId }, data: { status: 'CLOSED', endedAt: new Date() } });
    this.invalidate(sessionId);
    await this.audit.log({ actorId: user.id, deviceId: s.deviceId, action: 'session.stopped', resourceType: 'session', resourceId: sessionId });
    this.realtime.toUser(user.id, WebEvents.sessionClosed, { sessionId, exitCode: null });
    return { ok: true };
  }

  /** Chamado pelo gateway quando o processo local termina. */
  async markClosed(deviceId: string, sessionId: string, exitCode: number | null) {
    const s = await this.prisma.agentSession.findFirst({ where: { id: sessionId, deviceId } });
    if (!s) return;
    this.invalidate(sessionId);
    if (s.status !== 'CLOSED') {
      await this.prisma.agentSession.update({ where: { id: sessionId }, data: { status: 'CLOSED', endedAt: new Date(), exitCode } });
    }
    this.realtime.toUser(s.userId, WebEvents.sessionClosed, { sessionId, exitCode });
  }

  /** Sessões ativas que o dispositivo não reporta mais (após reconexão). */
  async reconcile(deviceId: string, activeSessions: string[]) {
    const stale = await this.prisma.agentSession.findMany({ where: { deviceId, status: { in: ['ACTIVE', 'STARTING'] }, id: { notIn: activeSessions } } });
    for (const s of stale) await this.markClosed(deviceId, s.id, null);
  }
}

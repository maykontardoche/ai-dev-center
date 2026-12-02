import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { z, type ZodTypeAny } from 'zod';
import {
  type AckResponse,
  AgentsDetectedSchema,
  DeviceEvents,
  EmergencyStopSchema,
  HeartbeatSchema,
  PROTOCOL_VERSION,
  ProjectSettingsSchema,
  ProjectUpsertSchema,
  ServerToDeviceEvents,
  SessionClosedSchema,
  SessionOpenedSchema,
  SessionOutputSchema,
  TaskCompletedSchema,
  TaskFailedSchema,
  TaskLocalApprovalSchema,
  TaskProgressSchema,
  TaskSyncSchema,
  WebEvents,
  WS_NAMESPACE_DEVICE,
} from '@adc/contracts';
import type { Prisma } from '@adc/database';
import { generateToken, hashToken, sanitizeRemoteUrl } from '@adc/security';
import { config } from '../../config';
import { AuditService } from '../../common/audit.service';
import { PolicyService } from '../../common/policy.service';
import { PrismaService } from '../../common/prisma.service';
import { RealtimeService } from '../../common/realtime.service';
import { NexusService } from '../nexus/nexus.service';
import { SessionsService } from '../sessions/sessions.service';

const ROTATE_AFTER_MS = 7 * 86_400_000;

interface DeviceSocketData {
  deviceId: string;
  userId: string;
}

/**
 * Canal do Desktop Agent. A conexão é sempre iniciada pelo computador do usuário
 * (nenhuma porta de entrada aberta — spec 4). Cada mensagem é validada (schema) e
 * autorizada (escopo do dispositivo) individualmente (spec 14).
 */
@WebSocketGateway({ namespace: WS_NAMESPACE_DEVICE })
export class DeviceGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger('DeviceGateway');

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly nexus: NexusService,
    private readonly sessions: SessionsService,
    private readonly audit: AuditService,
    private readonly policy: PolicyService,
  ) {}

  afterInit(ns: Namespace) {
    this.realtime.registerDeviceNamespace(ns);
    ns.use(async (socket, next) => {
      try {
        const auth = (socket.handshake.auth ?? {}) as { token?: string; protocolVersion?: number };
        if (auth.protocolVersion !== PROTOCOL_VERSION) return next(new Error('PROTOCOL_MISMATCH'));
        if (!auth.token || typeof auth.token !== 'string' || auth.token.length > 200) return next(new Error('UNAUTHORIZED'));
        const device = await this.prisma.device.findUnique({ where: { tokenHash: hashToken(auth.token) }, include: { user: true } });
        if (!device) {
          await this.audit.log({ actorType: 'device', action: 'device.auth_failed', resourceType: 'device', outcome: 'denied', ipAddress: socket.handshake.address });
          return next(new Error('UNAUTHORIZED'));
        }
        if (device.status === 'REVOKED' || device.revokedAt) return next(new Error('REVOKED'));
        if (device.tokenExpiresAt < new Date()) return next(new Error('TOKEN_EXPIRED'));
        if (device.user.status !== 'ACTIVE') return next(new Error('USER_BLOCKED'));
        (socket.data as DeviceSocketData).deviceId = device.id;
        (socket.data as DeviceSocketData).userId = device.userId;
        next();
      } catch (err) {
        this.logger.error(`Falha na autenticação do dispositivo: ${String(err)}`);
        next(new Error('UNAUTHORIZED'));
      }
    });
  }

  async handleConnection(socket: Socket) {
    const { deviceId, userId } = socket.data as DeviceSocketData;
    if (!deviceId) return socket.disconnect(true);

    const previous = this.realtime.getDeviceSocketId(deviceId);
    if (previous && previous !== socket.id) this.realtime.disconnectDevice(deviceId);
    this.realtime.setDeviceSocket(deviceId, socket.id);
    void socket.join(`device:${deviceId}`);

    const device = await this.prisma.device.findUniqueOrThrow({ where: { id: deviceId }, include: { user: true } });
    let rotatedToken: { token: string; expiresAt: string } | null = null;
    const data: Prisma.DeviceUpdateInput = { status: 'ONLINE', lastSeenAt: new Date(), lastIp: socket.handshake.address };
    if (Date.now() - device.tokenRotatedAt.getTime() > ROTATE_AFTER_MS) {
      const token = generateToken('adcd', 32);
      const expiresAt = new Date(Date.now() + config.DEVICE_TOKEN_TTL_DAYS * 86_400_000);
      Object.assign(data, { tokenHash: hashToken(token), tokenExpiresAt: expiresAt, tokenRotatedAt: new Date() });
      rotatedToken = { token, expiresAt: expiresAt.toISOString() };
      await this.audit.log({ actorType: 'system', deviceId, action: 'device.token_rotated', resourceType: 'device', resourceId: deviceId });
    }
    await this.prisma.device.update({ where: { id: deviceId }, data });

    socket.emit(ServerToDeviceEvents.welcome, {
      deviceId,
      user: { id: device.user.id, name: device.user.name },
      policy: await this.policy.get(),
      serverTime: new Date().toISOString(),
      rotatedToken,
    });
    socket.emit(ServerToDeviceEvents.detectAgents, {});
    this.realtime.toUser(userId, WebEvents.deviceStatus, { deviceId, status: 'ONLINE' });
    this.logger.log(`Dispositivo conectado: ${device.name} (${deviceId})`);
  }

  async handleDisconnect(socket: Socket) {
    const { deviceId, userId } = socket.data as DeviceSocketData;
    if (!deviceId) return;
    if (this.realtime.getDeviceSocketId(deviceId) === socket.id) {
      this.realtime.setDeviceSocket(deviceId, null);
      await this.prisma.device.updateMany({ where: { id: deviceId, status: 'ONLINE' }, data: { status: 'OFFLINE', lastSeenAt: new Date() } });
      this.realtime.toUser(userId, WebEvents.deviceStatus, { deviceId, status: 'OFFLINE' });
      // Processos locais continuam: a desconexão de rede NÃO encerra tarefas (spec 17/18).
    }
  }

  private parse<T extends ZodTypeAny>(schema: T, body: unknown): z.infer<T> | null {
    const r = schema.safeParse(body);
    if (!r.success) {
      this.logger.warn(`Payload inválido do dispositivo: ${r.error.issues.map((i) => i.message).join('; ')}`);
      return null;
    }
    return r.data;
  }

  private ctx(socket: Socket): DeviceSocketData {
    return socket.data as DeviceSocketData;
  }

  @SubscribeMessage(DeviceEvents.heartbeat)
  async heartbeat(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown): Promise<AckResponse> {
    const hb = this.parse(HeartbeatSchema, body);
    if (!hb) return { ok: false, error: 'INVALID_PAYLOAD' };
    const { deviceId } = this.ctx(socket);
    await this.prisma.device.update({ where: { id: deviceId }, data: { lastSeenAt: new Date(), paused: hb.paused, desktopAgentVersion: hb.desktopAgentVersion, status: 'ONLINE' } });
    await this.sessions.reconcile(deviceId, hb.activeSessions);
    return { ok: true };
  }

  @SubscribeMessage(DeviceEvents.agentsDetected)
  async agentsDetected(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown): Promise<AckResponse> {
    const payload = this.parse(AgentsDetectedSchema, body);
    if (!payload) return { ok: false, error: 'INVALID_PAYLOAD' };
    const { deviceId, userId } = this.ctx(socket);
    const before = await this.prisma.agentInstallation.findMany({ where: { deviceId } });
    for (const a of payload.agents) {
      const data = {
        version: a.version,
        minimumVersion: a.minimumVersion ?? null,
        installationStatus: a.installStatus,
        authenticationStatus: a.authStatus,
        authMethod: a.authMethod,
        capabilities: a.capabilities as unknown as Prisma.InputJsonValue,
        components: a.components as unknown as Prisma.InputJsonValue,
        busy: a.busy,
        error: a.error ?? null,
        detectedAt: new Date(a.detectedAt),
      };
      await this.prisma.agentInstallation.upsert({
        where: { deviceId_agentType: { deviceId, agentType: a.agentType } },
        update: data,
        create: { deviceId, agentType: a.agentType, ...data },
      });
    }
    const changed = payload.agents.filter((a) => {
      const prev = before.find((b) => b.agentType === a.agentType);
      return !prev || prev.installationStatus !== a.installStatus || prev.authenticationStatus !== a.authStatus || prev.version !== a.version;
    });
    if (changed.length) {
      await this.audit.log({
        actorType: 'device',
        actorId: userId,
        deviceId,
        action: 'agent.status_changed',
        resourceType: 'device',
        resourceId: deviceId,
        metadata: { agents: changed.map((a) => ({ type: a.agentType, install: a.installStatus, auth: a.authStatus, version: a.version })) },
      });
    }
    this.realtime.toUser(userId, WebEvents.agentsUpdated, { deviceId });
    return { ok: true };
  }

  @SubscribeMessage(DeviceEvents.projectUpsert)
  async projectUpsert(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown): Promise<AckResponse> {
    const p = this.parse(ProjectUpsertSchema, body);
    if (!p) return { ok: false, error: 'INVALID_PAYLOAD' };
    const { deviceId, userId } = this.ctx(socket);
    const existing = await this.prisma.project.findUnique({ where: { id: p.projectId } });
    if (existing && (existing.deviceId !== deviceId || existing.userId !== userId)) {
      await this.audit.log({ actorType: 'device', deviceId, action: 'security.project_scope_violation', resourceType: 'project', resourceId: p.projectId, outcome: 'denied' });
      return { ok: false, error: 'FORBIDDEN' };
    }
    const data = {
      name: p.name,
      localPath: p.localPathDisplay,
      isGitRepo: p.isGitRepo,
      repositoryUrl: sanitizeRemoteUrl(p.repositoryUrl),
      currentBranch: p.currentBranch,
      defaultBranch: p.defaultBranch,
      removedAt: null,
    };
    if (existing) {
      await this.prisma.project.update({ where: { id: p.projectId }, data: { ...data, name: existing.removedAt ? p.name : existing.name } });
    } else {
      await this.prisma.project.create({
        data: { id: p.projectId, userId, deviceId, ...data, settings: ProjectSettingsSchema.parse({}) as unknown as Prisma.InputJsonValue },
      });
      await this.audit.log({ actorId: userId, actorType: 'device', deviceId, action: 'project.registered', resourceType: 'project', resourceId: p.projectId, metadata: { name: p.name, git: p.isGitRepo } });
    }
    this.realtime.toUser(userId, WebEvents.projectsUpdated, { projectId: p.projectId });
    return { ok: true };
  }

  @SubscribeMessage(DeviceEvents.projectRemoved)
  async projectRemoved(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown): Promise<AckResponse> {
    const p = this.parse(z.object({ projectId: z.string().uuid() }), body);
    if (!p) return { ok: false, error: 'INVALID_PAYLOAD' };
    const { deviceId, userId } = this.ctx(socket);
    await this.prisma.project.updateMany({ where: { id: p.projectId, deviceId }, data: { removedAt: new Date() } });
    this.realtime.toUser(userId, WebEvents.projectsUpdated, { projectId: p.projectId });
    return { ok: true };
  }

  @SubscribeMessage(DeviceEvents.taskAccepted)
  taskAccepted(): AckResponse {
    return { ok: true };
  }

  @SubscribeMessage(DeviceEvents.taskProgress)
  async taskProgress(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown): Promise<AckResponse> {
    const p = this.parse(TaskProgressSchema, body);
    if (!p) return { ok: false, error: 'INVALID_PAYLOAD' };
    await this.nexus.onTaskProgress(this.ctx(socket).deviceId, p.taskId, p.events);
    return { ok: true };
  }

  @SubscribeMessage(DeviceEvents.taskLocalApproval)
  async taskLocalApproval(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown): Promise<AckResponse> {
    const p = this.parse(TaskLocalApprovalSchema, body);
    if (!p) return { ok: false, error: 'INVALID_PAYLOAD' };
    await this.nexus.onLocalApproval(this.ctx(socket).deviceId, p.taskId, p.reason);
    return { ok: true };
  }

  @SubscribeMessage(DeviceEvents.taskCompleted)
  async taskCompleted(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown): Promise<AckResponse> {
    const p = this.parse(TaskCompletedSchema, body);
    if (!p) return { ok: false, error: 'INVALID_PAYLOAD' };
    await this.nexus.onTaskCompleted(this.ctx(socket).deviceId, p.taskId, p.result);
    return { ok: true };
  }

  @SubscribeMessage(DeviceEvents.taskFailed)
  async taskFailed(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown): Promise<AckResponse> {
    const p = this.parse(TaskFailedSchema, body);
    if (!p) return { ok: false, error: 'INVALID_PAYLOAD' };
    await this.nexus.onTaskFailed(this.ctx(socket).deviceId, p.taskId, p.error, p.retryable, p.cancelled);
    return { ok: true };
  }

  @SubscribeMessage(DeviceEvents.taskSync)
  async taskSync(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown): Promise<AckResponse> {
    const p = this.parse(TaskSyncSchema, body);
    if (!p) return { ok: false, error: 'INVALID_PAYLOAD' };
    await this.nexus.onTaskSync(this.ctx(socket).deviceId, p.running);
    return { ok: true };
  }

  @SubscribeMessage(DeviceEvents.sessionOpened)
  async sessionOpened(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown): Promise<AckResponse> {
    const p = this.parse(SessionOpenedSchema, body);
    if (!p) return { ok: false, error: 'INVALID_PAYLOAD' };
    const route = await this.sessions.resolve(p.sessionId);
    if (!route || route.deviceId !== this.ctx(socket).deviceId) return { ok: false, error: 'FORBIDDEN' };
    this.realtime.toUser(route.userId, WebEvents.sessionOpened, p);
    return { ok: true };
  }

  @SubscribeMessage(DeviceEvents.sessionOutput)
  async sessionOutput(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const p = this.parse(SessionOutputSchema, body);
    if (!p) return;
    const route = await this.sessions.resolve(p.sessionId);
    if (!route || route.deviceId !== this.ctx(socket).deviceId) return;
    // Retransmissão direta: a saída do terminal não é persistida no servidor.
    this.realtime.toUser(route.userId, WebEvents.sessionOutput, p);
  }

  @SubscribeMessage(DeviceEvents.sessionClosed)
  async sessionClosed(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown): Promise<AckResponse> {
    const p = this.parse(SessionClosedSchema, body);
    if (!p) return { ok: false, error: 'INVALID_PAYLOAD' };
    await this.sessions.markClosed(this.ctx(socket).deviceId, p.sessionId, p.exitCode);
    return { ok: true };
  }

  @SubscribeMessage(DeviceEvents.emergencyStop)
  async emergencyStop(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown): Promise<AckResponse> {
    const p = this.parse(EmergencyStopSchema, body);
    if (!p) return { ok: false, error: 'INVALID_PAYLOAD' };
    const { deviceId, userId } = this.ctx(socket);
    await this.nexus.onEmergencyStop(deviceId, p.stoppedTasks);
    for (const s of p.stoppedSessions) await this.sessions.markClosed(deviceId, s, null);
    await this.audit.log({ actorId: userId, actorType: 'device', deviceId, action: 'security.emergency_stop', resourceType: 'device', resourceId: deviceId, metadata: p });
    this.realtime.notify(userId, 'warning', 'Parada de emergência', 'Todas as tarefas e sessões remotas foram encerradas no seu computador.');
    return { ok: true };
  }
}

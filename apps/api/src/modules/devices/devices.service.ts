import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { PairingPollResponse, PairingStartInput, PairingStartResponse } from '@adc/contracts';
import { ServerToDeviceEvents, WebEvents } from '@adc/contracts';
import type { Device, User } from '@adc/database';
import { generateToken, generateUserCode, hashToken, normalizeUserCode, safeEqualHex } from '@adc/security';
import { config } from '../../config';
import { AuditService } from '../../common/audit.service';
import { PrismaService } from '../../common/prisma.service';
import { RealtimeService } from '../../common/realtime.service';
import { toAgentView } from '../agents/availability';

const PAIRING_TTL_MS = 10 * 60_000;

@Injectable()
export class DevicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  // ---------- Pareamento ----------

  async startPairing(input: PairingStartInput, ip: string): Promise<PairingStartResponse> {
    const pollSecret = generateToken('adcp', 32);
    let userCode = generateUserCode();
    for (let i = 0; i < 5 && (await this.prisma.devicePairing.findUnique({ where: { userCode } })); i++) userCode = generateUserCode();
    const pairing = await this.prisma.devicePairing.create({
      data: {
        userCode,
        pollSecretHash: hashToken(pollSecret),
        deviceName: input.deviceName,
        operatingSystem: input.operatingSystem,
        desktopAgentVersion: input.desktopAgentVersion,
        publicKeyFingerprint: input.publicKeyFingerprint,
        ipAddress: ip,
        expiresAt: new Date(Date.now() + PAIRING_TTL_MS),
      },
    });
    return {
      pairingId: pairing.id,
      userCode,
      pollSecret,
      verificationUrl: `${config.WEB_ORIGIN}/pair?code=${userCode}`,
      expiresAt: pairing.expiresAt.toISOString(),
      intervalSec: 3,
    };
  }

  async getPendingPairing(code: string) {
    const pairing = await this.prisma.devicePairing.findUnique({ where: { userCode: normalizeUserCode(code) } });
    if (!pairing || pairing.status !== 'PENDING' || pairing.expiresAt < new Date()) {
      throw new NotFoundException('Código de pareamento inválido ou expirado.');
    }
    return {
      deviceName: pairing.deviceName,
      operatingSystem: pairing.operatingSystem,
      desktopAgentVersion: pairing.desktopAgentVersion,
      requestedAt: pairing.createdAt,
      expiresAt: pairing.expiresAt,
    };
  }

  async decidePairing(user: User, code: string, approve: boolean, ip: string) {
    const pairing = await this.prisma.devicePairing.findUnique({ where: { userCode: normalizeUserCode(code) } });
    if (!pairing || pairing.status !== 'PENDING' || pairing.expiresAt < new Date()) {
      throw new NotFoundException('Código de pareamento inválido ou expirado.');
    }
    await this.prisma.devicePairing.update({
      where: { id: pairing.id },
      data: { status: approve ? 'APPROVED' : 'DENIED', userId: user.id, approvedAt: new Date() },
    });
    await this.audit.log({
      actorId: user.id,
      action: approve ? 'device.pairing_approved' : 'device.pairing_denied',
      resourceType: 'pairing',
      resourceId: pairing.id,
      ipAddress: ip,
      metadata: { deviceName: pairing.deviceName, os: pairing.operatingSystem, pairingIp: pairing.ipAddress },
    });
    return { ok: true, deviceName: pairing.deviceName };
  }

  /** Desktop consulta o pareamento; quando aprovado, recebe o token UMA única vez. */
  async pollPairing(pairingId: string, pollSecret: string): Promise<PairingPollResponse> {
    const pairing = await this.prisma.devicePairing.findUnique({ where: { id: pairingId } });
    if (!pairing || !safeEqualHex(pairing.pollSecretHash, hashToken(pollSecret))) {
      throw new ForbiddenException('Pareamento inválido.');
    }
    if (pairing.status === 'DENIED') return { status: 'denied' };
    if (pairing.status === 'CONSUMED') return { status: 'expired' };
    if (pairing.expiresAt < new Date() && pairing.status === 'PENDING') {
      await this.prisma.devicePairing.update({ where: { id: pairing.id }, data: { status: 'EXPIRED' } });
      return { status: 'expired' };
    }
    if (pairing.status !== 'APPROVED' || !pairing.userId) return { status: 'pending' };

    const user = await this.prisma.user.findUnique({ where: { id: pairing.userId } });
    if (!user || user.status !== 'ACTIVE') return { status: 'denied' };

    const deviceToken = generateToken('adcd', 32);
    const tokenExpiresAt = new Date(Date.now() + config.DEVICE_TOKEN_TTL_DAYS * 86_400_000);
    const device = await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.devicePairing.updateMany({ where: { id: pairing.id, status: 'APPROVED' }, data: { status: 'CONSUMED' } });
      if (consumed.count !== 1) throw new BadRequestException('Pareamento já utilizado.');
      const d = await tx.device.create({
        data: {
          userId: user.id,
          name: pairing.deviceName,
          operatingSystem: pairing.operatingSystem,
          desktopAgentVersion: pairing.desktopAgentVersion,
          publicKeyFingerprint: pairing.publicKeyFingerprint,
          tokenHash: hashToken(deviceToken),
          tokenExpiresAt,
        },
      });
      await tx.devicePairing.update({ where: { id: pairing.id }, data: { deviceId: d.id } });
      return d;
    });
    await this.audit.log({ actorId: user.id, actorType: 'user', deviceId: device.id, action: 'device.paired', resourceType: 'device', resourceId: device.id, metadata: { name: device.name, os: device.operatingSystem } });
    this.realtime.toUser(user.id, WebEvents.deviceStatus, { deviceId: device.id, status: 'OFFLINE' });
    this.realtime.notify(user.id, 'success', 'Dispositivo pareado', `${device.name} foi vinculado à sua conta.`, '/devices');
    return {
      status: 'approved',
      deviceId: device.id,
      deviceToken,
      tokenExpiresAt: tokenExpiresAt.toISOString(),
      user: { id: user.id, name: user.name, email: user.email },
    };
  }

  // ---------- Consulta / gestão ----------

  async listForUser(userId: string) {
    const devices = await this.prisma.device.findMany({
      where: { userId },
      include: { agents: true, _count: { select: { projects: { where: { removedAt: null } } } } },
      orderBy: { createdAt: 'desc' },
    });
    return devices.map((d) => this.view(d));
  }

  view(d: Device & { agents?: Parameters<typeof toAgentView>[0][]; _count?: { projects: number }; user?: { id: string; name: string; email: string } }) {
    const online = d.status !== 'REVOKED' && this.realtime.isDeviceOnline(d.id);
    return {
      id: d.id,
      name: d.name,
      operatingSystem: d.operatingSystem,
      desktopAgentVersion: d.desktopAgentVersion,
      status: d.status === 'REVOKED' ? 'REVOKED' : online ? 'ONLINE' : 'OFFLINE',
      paused: d.paused,
      lastSeenAt: d.lastSeenAt,
      createdAt: d.createdAt,
      revokedAt: d.revokedAt,
      tokenExpiresAt: d.tokenExpiresAt,
      projectCount: d._count?.projects ?? 0,
      user: d.user,
      agents: (d.agents ?? []).map((a) => toAgentView(a, online)).filter(Boolean),
    };
  }

  async getOwned(user: User, id: string, allowAdmin = false) {
    const device = await this.prisma.device.findUnique({ where: { id } });
    if (!device || (device.userId !== user.id && !(allowAdmin && user.role === 'ADMIN'))) {
      throw new NotFoundException('Dispositivo não encontrado.');
    }
    return device;
  }

  async rename(user: User, id: string, name: string) {
    await this.getOwned(user, id);
    await this.prisma.device.update({ where: { id }, data: { name: name.slice(0, 120) } });
    return { ok: true };
  }

  /** Revogação imediata: invalida token, desconecta e cancela tarefas ativas. */
  async revoke(actor: User, id: string, ip?: string) {
    const device = await this.getOwned(actor, id, true);
    if (device.status === 'REVOKED') return { ok: true };
    await this.prisma.$transaction([
      this.prisma.device.update({
        where: { id },
        data: { status: 'REVOKED', revokedAt: new Date(), revokedById: actor.id, tokenHash: `revoked:${id}:${Date.now()}` },
      }),
      this.prisma.task.updateMany({
        where: { deviceId: id, status: { in: ['QUEUED', 'RUNNING', 'IN_REVIEW', 'TESTING', 'PLANNED', 'AWAITING_APPROVAL'] } },
        data: { status: 'CANCELLED', error: 'Dispositivo revogado', completedAt: new Date() },
      }),
      this.prisma.mission.updateMany({
        where: { deviceId: id, status: { in: ['PLANNING', 'AWAITING_PLAN_APPROVAL', 'RUNNING', 'AWAITING_APPROVAL'] } },
        data: { status: 'CANCELLED', error: 'Dispositivo revogado', completedAt: new Date() },
      }),
      this.prisma.agentSession.updateMany({ where: { deviceId: id, status: { in: ['STARTING', 'ACTIVE'] } }, data: { status: 'CLOSED', endedAt: new Date() } }),
    ]);
    this.realtime.disconnectDevice(id, ServerToDeviceEvents.revoked, { reason: 'Dispositivo revogado pelo administrador ou proprietário.' });
    await this.audit.log({ actorId: actor.id, deviceId: id, action: 'device.revoked', resourceType: 'device', resourceId: id, ipAddress: ip, metadata: { ownerId: device.userId, byAdmin: actor.id !== device.userId } });
    this.realtime.toUser(device.userId, WebEvents.deviceStatus, { deviceId: id, status: 'REVOKED' });
    if (actor.id !== device.userId) {
      this.realtime.notify(device.userId, 'warning', 'Dispositivo revogado', `${device.name} foi revogado por um administrador.`, '/devices');
    }
    return { ok: true };
  }
}

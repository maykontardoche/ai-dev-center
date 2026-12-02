import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { AGENT_TYPES, ServerToDeviceEvents } from '@adc/contracts';
import type { User } from '@adc/database';
import { CurrentUser, Roles, ZodPipe } from '../../common/http';
import { PolicyService } from '../../common/policy.service';
import { PrismaService } from '../../common/prisma.service';
import { RealtimeService } from '../../common/realtime.service';
import { toAgentView } from './availability';

@Controller('agents')
export class AgentsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly policy: PolicyService,
  ) {}

  @Get()
  async list(@CurrentUser() user: User) {
    const devices = await this.prisma.device.findMany({ where: { userId: user.id, status: { not: 'REVOKED' } }, include: { agents: true } });
    return devices.flatMap((d) => {
      const online = this.realtime.isDeviceOnline(d.id);
      return d.agents.map((a) => ({ ...toAgentView(a, online)!, deviceName: d.name })).filter((a) => a.agentType);
    });
  }

  /** Prontidão para tarefas de IA: exige pelo menos um agente utilizável (spec 2). */
  @Get('readiness')
  async readiness(@CurrentUser() user: User) {
    const policy = await this.policy.get();
    const devices = await this.prisma.device.findMany({ where: { userId: user.id, status: { not: 'REVOKED' } }, include: { agents: true } });
    const onlineDevices = devices.filter((d) => this.realtime.isDeviceOnline(d.id));
    const views = onlineDevices.flatMap((d) => d.agents.map((a) => toAgentView(a, true)).filter((v): v is NonNullable<typeof v> => Boolean(v)));
    const usable = views.filter((v) => v.usable && policy.allowedAgents.includes(v.agentType));
    const steps = {
      paired: devices.length > 0,
      online: onlineDevices.length > 0,
      agentInstalled: views.some((v) => v.installStatus !== 'NOT_INSTALLED'),
      agentUsable: usable.length > 0,
    };
    const missing: string[] = [];
    if (!steps.paired) missing.push('Instale o Desktop Agent e pareie este computador.');
    else if (!steps.online) missing.push('Abra o Desktop Agent: nenhum dispositivo seu está online.');
    else if (!steps.agentInstalled) missing.push('Instale pelo menos um agente: Claude Code, OpenAI Codex ou Cursor CLI.');
    else if (!steps.agentUsable) missing.push('Autentique pelo menos um agente pelo fluxo oficial (ex.: `claude auth login` ou `codex login`).');
    return {
      ready: steps.agentUsable,
      steps,
      missing,
      usableAgents: [...new Set(usable.map((u) => u.agentType))],
      allowedAgents: policy.allowedAgents,
    };
  }

  @Post('detect')
  @Roles('ADMIN', 'DEVELOPER')
  @HttpCode(202)
  async detect(@CurrentUser() user: User, @Body(new ZodPipe(z.object({ deviceId: z.string() }))) body: { deviceId: string }) {
    const device = await this.prisma.device.findFirst({ where: { id: body.deviceId, userId: user.id, status: { not: 'REVOKED' } } });
    if (!device) throw new NotFoundException('Dispositivo não encontrado.');
    if (!this.realtime.toDevice(device.id, ServerToDeviceEvents.detectAgents, {})) {
      throw new ServiceUnavailableException('Dispositivo offline.');
    }
    return { ok: true };
  }

  @Get(':deviceId/:agentType/capabilities')
  async capabilities(@CurrentUser() user: User, @Param('deviceId') deviceId: string, @Param('agentType') agentType: string) {
    if (!(AGENT_TYPES as readonly string[]).includes(agentType)) throw new NotFoundException();
    const row = await this.prisma.agentInstallation.findFirst({ where: { deviceId, agentType, device: { userId: user.id } } });
    if (!row) throw new NotFoundException();
    return toAgentView(row, this.realtime.isDeviceOnline(deviceId));
  }
}

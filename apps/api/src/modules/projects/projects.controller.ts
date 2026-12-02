import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { AGENT_TYPES, ProjectSettingsSchema, ServerToDeviceEvents, UpdateProjectSchema, type UpdateProjectInput, WebEvents, withNewAgents } from '@adc/contracts';
import type { Prisma, Project, User } from '@adc/database';
import { AuditService } from '../../common/audit.service';
import { CurrentUser, Roles, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma.service';
import { RealtimeService } from '../../common/realtime.service';

export function projectSettings(p: Pick<Project, 'settings'>) {
  const s = ProjectSettingsSchema.parse(p.settings ?? {});
  // Agentes que surgiram depois da última edição do projeto entram liberados.
  return { ...s, allowedAgents: withNewAgents(s.allowedAgents, s.knownAgents), knownAgents: [...AGENT_TYPES] };
}

@Controller('projects')
export class ProjectsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async list(@CurrentUser() user: User) {
    const projects = await this.prisma.project.findMany({
      where: { userId: user.id, removedAt: null },
      include: {
        device: { select: { id: true, name: true, status: true } },
        _count: { select: { missions: true } },
        missions: { orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, title: true, status: true, createdAt: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
    return projects.map((p) => ({
      id: p.id,
      name: p.name,
      localPath: p.localPath,
      isGitRepo: p.isGitRepo,
      repositoryUrl: p.repositoryUrl,
      currentBranch: p.currentBranch,
      defaultBranch: p.defaultBranch,
      settings: projectSettings(p),
      device: { ...p.device, online: p.device.status !== 'REVOKED' && this.realtime.isDeviceOnline(p.device.id) },
      missionCount: p._count.missions,
      lastMission: p.missions[0] ?? null,
      updatedAt: p.updatedAt,
      createdAt: p.createdAt,
    }));
  }

  @Get(':id')
  async get(@CurrentUser() user: User, @Param('id') id: string) {
    const p = await this.prisma.project.findFirst({
      where: { id, userId: user.id, removedAt: null },
      include: {
        device: { select: { id: true, name: true, status: true } },
        missions: { orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, title: true, status: true, mode: true, createdAt: true, completedAt: true } },
      },
    });
    if (!p) throw new NotFoundException('Projeto não encontrado.');
    return { ...p, settings: projectSettings(p), device: { ...p.device, online: this.realtime.isDeviceOnline(p.device.id) } };
  }

  /**
   * Cadastro de projeto: o painel NÃO envia caminhos. Ele pede ao Desktop Agent que abra
   * o seletor de pastas no computador do usuário, que confirma localmente (spec 7).
   */
  @Post()
  @Roles('ADMIN', 'DEVELOPER')
  @HttpCode(202)
  async requestAdd(@CurrentUser() user: User, @Body(new ZodPipe(z.object({ deviceId: z.string() }))) body: { deviceId: string }) {
    const device = await this.prisma.device.findFirst({ where: { id: body.deviceId, userId: user.id, status: { not: 'REVOKED' } } });
    if (!device) throw new NotFoundException('Dispositivo não encontrado.');
    if (!this.realtime.toDevice(device.id, ServerToDeviceEvents.addProjectRequest, {})) {
      throw new ServiceUnavailableException('Dispositivo offline. Abra o Desktop Agent.');
    }
    return { ok: true, message: 'Confirme a pasta do projeto na janela aberta no seu computador.' };
  }

  @Patch(':id')
  @Roles('ADMIN', 'DEVELOPER')
  async update(@CurrentUser() user: User, @Param('id') id: string, @Body(new ZodPipe(UpdateProjectSchema)) body: UpdateProjectInput) {
    const p = await this.prisma.project.findFirst({ where: { id, userId: user.id, removedAt: null } });
    if (!p) throw new NotFoundException('Projeto não encontrado.');
    const settings = ProjectSettingsSchema.parse({ ...projectSettings(p), ...(body.settings ?? {}) });
    const updated = await this.prisma.project.update({
      where: { id },
      data: { name: body.name ?? p.name, settings: settings as unknown as Prisma.InputJsonValue },
    });
    await this.audit.log({ actorId: user.id, action: 'project.updated', resourceType: 'project', resourceId: id, metadata: { name: body.name, settings: body.settings } });
    this.realtime.toUser(user.id, WebEvents.projectsUpdated, { projectId: id });
    return { ...updated, settings };
  }

  /** Remove apenas o cadastro. Nenhum arquivo do computador do usuário é tocado. */
  @Delete(':id')
  @Roles('ADMIN', 'DEVELOPER')
  async remove(@CurrentUser() user: User, @Param('id') id: string) {
    const p = await this.prisma.project.findFirst({ where: { id, userId: user.id, removedAt: null } });
    if (!p) throw new NotFoundException('Projeto não encontrado.');
    await this.prisma.project.update({ where: { id }, data: { removedAt: new Date() } });
    this.realtime.toDevice(p.deviceId, 'project.forget', { projectId: id });
    await this.audit.log({ actorId: user.id, action: 'project.removed', resourceType: 'project', resourceId: id, metadata: { name: p.name } });
    this.realtime.toUser(user.id, WebEvents.projectsUpdated, { projectId: id });
    return { ok: true };
  }
}

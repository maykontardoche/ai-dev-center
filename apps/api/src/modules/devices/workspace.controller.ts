import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, ServiceUnavailableException } from '@nestjs/common';
import {
  AddWorkspaceRootSchema,
  CreateWorkspaceProjectSchema,
  type CreateWorkspaceProjectInput,
  ImportWorkspaceProjectSchema,
  type ImportWorkspaceProjectInput,
  ServerToDeviceEvents,
  WebEvents,
  WorkspaceListingSchema,
} from '@adc/contracts';
import type { User } from '@adc/database';
import { AuditService } from '../../common/audit.service';
import { CurrentUser, Roles, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma.service';
import { RealtimeService } from '../../common/realtime.service';

/**
 * Criação e importação de projetos pelo navegador.
 *
 * O painel nunca envia caminhos arbitrários: ele referencia uma "pasta de trabalho" (raiz)
 * autorizada no computador do usuário por ID, e um NOME de pasta validado. O Desktop Agent
 * resolve o caminho real, garante que fica dentro da raiz e cria/autoriza o projeto.
 * Adicionar uma nova raiz exige confirmação no próprio computador.
 */
@Controller('devices/:deviceId/workspace')
@Roles('ADMIN', 'DEVELOPER')
export class WorkspaceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditService,
  ) {}

  private async device(user: User, deviceId: string) {
    const d = await this.prisma.device.findFirst({ where: { id: deviceId, userId: user.id, status: { not: 'REVOKED' } } });
    if (!d) throw new NotFoundException('Dispositivo não encontrado.');
    if (!this.realtime.isDeviceOnline(d.id)) throw new ServiceUnavailableException(`"${d.name}" está offline. Abra o Desktop Agent.`);
    return d;
  }

  private async relay(deviceId: string, event: string, payload: unknown, timeoutMs: number) {
    const ack = await this.realtime.toDeviceWithAck(deviceId, event, payload, timeoutMs);
    if (!ack.ok) {
      if (ack.error === 'ACK_TIMEOUT') throw new ServiceUnavailableException('O Desktop Agent não respondeu a tempo.');
      throw new BadRequestException(ack.error);
    }
    return ack.data;
  }

  @Get()
  async list(@CurrentUser() user: User, @Param('deviceId') deviceId: string) {
    const d = await this.device(user, deviceId);
    const data = await this.relay(d.id, ServerToDeviceEvents.workspaceList, {}, 15_000);
    const parsed = WorkspaceListingSchema.safeParse(data);
    if (!parsed.success) throw new BadRequestException('Resposta inválida do Desktop Agent (atualize o app).');
    return parsed.data;
  }

  @Post('roots')
  async addRoot(@CurrentUser() user: User, @Param('deviceId') deviceId: string, @Body(new ZodPipe(AddWorkspaceRootSchema)) body: { path?: string }) {
    const d = await this.device(user, deviceId);
    const data = await this.relay(d.id, ServerToDeviceEvents.workspaceAddRoot, body, 180_000);
    await this.audit.log({ actorId: user.id, deviceId: d.id, action: 'workspace.root_added', resourceType: 'device', resourceId: d.id });
    return data;
  }

  @Post('projects')
  async create(@CurrentUser() user: User, @Param('deviceId') deviceId: string, @Body(new ZodPipe(CreateWorkspaceProjectSchema)) body: CreateWorkspaceProjectInput) {
    const d = await this.device(user, deviceId);
    const data = (await this.relay(d.id, ServerToDeviceEvents.workspaceCreateProject, body, 60_000)) as { projectId: string };
    await this.audit.log({ actorId: user.id, deviceId: d.id, action: 'project.created', resourceType: 'project', resourceId: data?.projectId, metadata: { name: body.name, template: body.template } });
    await this.waitForProject(data?.projectId);
    this.realtime.toUser(user.id, WebEvents.projectsUpdated, { projectId: data?.projectId });
    return data;
  }

  @Post('import')
  async import(@CurrentUser() user: User, @Param('deviceId') deviceId: string, @Body(new ZodPipe(ImportWorkspaceProjectSchema)) body: ImportWorkspaceProjectInput) {
    const d = await this.device(user, deviceId);
    const data = (await this.relay(d.id, ServerToDeviceEvents.workspaceImportProject, body, 30_000)) as { projectId: string };
    await this.waitForProject(data?.projectId);
    this.realtime.toUser(user.id, WebEvents.projectsUpdated, { projectId: data?.projectId });
    return data;
  }

  /** O registro chega por `project.upsert`; aguarda brevemente para o painel já encontrá-lo. */
  private async waitForProject(projectId?: string) {
    if (!projectId) return;
    for (let i = 0; i < 20; i++) {
      if (await this.prisma.project.findFirst({ where: { id: projectId, removedAt: null } })) return;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}

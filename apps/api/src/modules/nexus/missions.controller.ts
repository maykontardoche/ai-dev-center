import { Body, Controller, Get, HttpCode, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { CreateMissionSchema, type CreateMissionInput, DecisionSchema, EditPlanSchema, type EditPlanInput } from '@adc/contracts';
import type { Prisma, User } from '@adc/database';
import { CurrentUser, Roles, ZodPipe } from '../../common/http';
import { PrismaService } from '../../common/prisma.service';
import { NexusService } from './nexus.service';

const MISSION_STATUSES = ['PLANNING', 'AWAITING_PLAN_APPROVAL', 'RUNNING', 'AWAITING_APPROVAL', 'COMPLETED', 'FAILED', 'CANCELLED'] as const;

@Controller('missions')
export class MissionsController {
  constructor(
    private readonly nexus: NexusService,
    private readonly prisma: PrismaService,
  ) {}

  @Post()
  @Roles('ADMIN', 'DEVELOPER')
  create(@CurrentUser() user: User, @Body(new ZodPipe(CreateMissionSchema)) body: CreateMissionInput) {
    return this.nexus.createMission(user, body);
  }

  @Get()
  async list(@CurrentUser() user: User, @Query('status') status?: string, @Query('projectId') projectId?: string, @Query('take') take?: string) {
    const where: Prisma.MissionWhereInput = { userId: user.id };
    if (status && (MISSION_STATUSES as readonly string[]).includes(status)) where.status = status as (typeof MISSION_STATUSES)[number];
    if (projectId) where.projectId = projectId;
    return this.prisma.mission.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: Math.min(Number(take) || 50, 200),
      include: {
        project: { select: { id: true, name: true } },
        tasks: { select: { id: true, status: true, kind: true, selectedAgent: true } },
      },
    });
  }

  /** Sala "Ao vivo": missões ativas de todos os projetos do usuário, com a equipe e a última atividade. */
  @Get('live')
  async live(@CurrentUser() user: User) {
    const missions = await this.prisma.mission.findMany({
      where: { userId: user.id, status: { in: ['PLANNING', 'AWAITING_PLAN_APPROVAL', 'RUNNING', 'AWAITING_APPROVAL'] } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        project: { select: { id: true, name: true } },
        device: { select: { id: true, name: true } },
        tasks: {
          orderBy: { position: 'asc' },
          select: { id: true, key: true, title: true, kind: true, status: true, selectedAgent: true, memberId: true, model: true, role: true, scope: true, startedAt: true },
        },
      },
    });
    const last = await Promise.all(
      missions.map((m) =>
        this.prisma.taskEvent.findFirst({
          where: { task: { missionId: m.id }, eventType: { in: ['message', 'tool', 'command', 'result', 'thinking'] } },
          orderBy: { createdAt: 'desc' },
          select: { taskId: true, eventType: true, message: true, createdAt: true },
        }),
      ),
    );
    return missions.map((m, i) => ({
      id: m.id,
      title: m.title,
      status: m.status,
      mode: m.mode,
      planner: m.planner,
      orchestratorAgent: m.orchestratorAgent,
      orchestratorModel: m.orchestratorModel,
      workerAgents: m.workerAgents,
      team: m.team,
      round: m.round,
      maxRounds: m.maxRounds,
      createdAt: m.createdAt,
      startedAt: m.startedAt,
      project: m.project,
      device: m.device,
      tasks: m.tasks,
      lastEvent: last[i] ? { ...last[i], message: last[i]!.message.slice(0, 300) } : null,
    }));
  }

  @Get(':id')
  async get(@CurrentUser() user: User, @Param('id') id: string) {
    await this.nexus.getOwnedMission(user, id);
    return this.prisma.mission.findUnique({
      where: { id },
      include: {
        project: { select: { id: true, name: true, isGitRepo: true, currentBranch: true } },
        device: { select: { id: true, name: true } },
        tasks: { orderBy: { position: 'asc' } },
        approvals: { orderBy: { createdAt: 'desc' } },
      },
    });
  }

  @Get(':id/events')
  async events(@CurrentUser() user: User, @Param('id') id: string, @Query('taskId') taskId?: string) {
    await this.nexus.getOwnedMission(user, id);
    return this.prisma.taskEvent.findMany({
      where: { task: { missionId: id }, ...(taskId ? { taskId } : {}) },
      orderBy: { createdAt: 'asc' },
      take: 3000,
    });
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Roles('ADMIN', 'DEVELOPER')
  cancel(@CurrentUser() user: User, @Param('id') id: string) {
    return this.nexus.cancelMission(user, id);
  }

  @Post(':id/retry')
  @HttpCode(200)
  @Roles('ADMIN', 'DEVELOPER')
  retry(@CurrentUser() user: User, @Param('id') id: string) {
    return this.nexus.retryMission(user, id);
  }

  @Patch(':id/plan')
  @Roles('ADMIN', 'DEVELOPER')
  editPlan(@CurrentUser() user: User, @Param('id') id: string, @Body(new ZodPipe(EditPlanSchema)) body: EditPlanInput) {
    return this.nexus.editPlan(user, id, body);
  }

  @Post(':id/approve-plan')
  @HttpCode(200)
  @Roles('ADMIN', 'DEVELOPER')
  async approvePlan(@CurrentUser() user: User, @Param('id') id: string, @Body(new ZodPipe(DecisionSchema)) body: { comment?: string }) {
    const a = await this.prisma.approval.findFirst({ where: { missionId: id, action: 'PLAN', status: 'PENDING', userId: user.id } });
    if (!a) throw new NotFoundException('Nenhum plano aguardando aprovação.');
    return this.nexus.decideApproval(user, a.id, true, body.comment);
  }

  @Post(':id/reject-plan')
  @HttpCode(200)
  @Roles('ADMIN', 'DEVELOPER')
  async rejectPlan(@CurrentUser() user: User, @Param('id') id: string, @Body(new ZodPipe(DecisionSchema)) body: { comment?: string }) {
    const a = await this.prisma.approval.findFirst({ where: { missionId: id, action: 'PLAN', status: 'PENDING', userId: user.id } });
    if (!a) throw new NotFoundException('Nenhum plano aguardando aprovação.');
    return this.nexus.decideApproval(user, a.id, false, body.comment);
  }
}

@Controller('tasks')
export class TasksController {
  constructor(
    private readonly nexus: NexusService,
    private readonly prisma: PrismaService,
  ) {}

  /** Histórico individual de execuções (spec 3, item 12). */
  @Get()
  list(@CurrentUser() user: User, @Query('status') status?: string, @Query('agent') agent?: string, @Query('take') take?: string) {
    return this.prisma.task.findMany({
      where: {
        userId: user.id,
        kind: { not: 'PLAN' },
        ...(status ? { status: status as never } : {}),
        ...(agent ? { selectedAgent: agent } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Number(take) || 100, 500),
      include: { mission: { select: { id: true, title: true } }, project: { select: { id: true, name: true } } },
    });
  }

  @Get(':id')
  async get(@CurrentUser() user: User, @Param('id') id: string) {
    const t = await this.prisma.task.findFirst({ where: { id, userId: user.id }, include: { approvals: true, mission: { select: { id: true, title: true } } } });
    if (!t) throw new NotFoundException('Tarefa não encontrada.');
    return t;
  }

  @Post()
  @Roles('ADMIN', 'DEVELOPER')
  create(@CurrentUser() user: User, @Body(new ZodPipe(CreateMissionSchema)) body: CreateMissionInput) {
    // Toda tarefa nasce de uma missão do NEXUS (com plano de uma ou mais etapas).
    return this.nexus.createMission(user, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Roles('ADMIN', 'DEVELOPER')
  cancel(@CurrentUser() user: User, @Param('id') id: string) {
    return this.nexus.cancelTask(user, id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Roles('ADMIN', 'DEVELOPER')
  approve(@CurrentUser() user: User, @Param('id') id: string, @Body(new ZodPipe(DecisionSchema)) body: { comment?: string }) {
    return this.nexus.approveTask(user, id, true, body.comment);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Roles('ADMIN', 'DEVELOPER')
  reject(@CurrentUser() user: User, @Param('id') id: string, @Body(new ZodPipe(DecisionSchema)) body: { comment?: string }) {
    return this.nexus.approveTask(user, id, false, body.comment);
  }
}

@Controller('approvals')
export class ApprovalsController {
  constructor(
    private readonly nexus: NexusService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  list(@CurrentUser() user: User, @Query('status') status?: string) {
    return this.prisma.approval.findMany({
      where: { userId: user.id, ...(status ? { status: status as never } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        mission: { select: { id: true, title: true, project: { select: { name: true } } } },
        task: { select: { id: true, title: true, kind: true, selectedAgent: true } },
      },
    });
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Roles('ADMIN', 'DEVELOPER')
  approve(@CurrentUser() user: User, @Param('id') id: string, @Body(new ZodPipe(DecisionSchema)) body: { comment?: string }) {
    return this.nexus.decideApproval(user, id, true, body.comment);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Roles('ADMIN', 'DEVELOPER')
  reject(@CurrentUser() user: User, @Param('id') id: string, @Body(new ZodPipe(DecisionSchema)) body: { comment?: string }) {
    return this.nexus.decideApproval(user, id, false, body.comment);
  }
}

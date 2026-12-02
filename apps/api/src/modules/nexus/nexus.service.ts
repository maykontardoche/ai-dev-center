import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import IORedis from 'ioredis';
import {
  ACTIVE_TASK_STATUSES,
  AGENT_LABELS,
  AGENT_TYPES,
  normalizeTeam,
  roleLabel,
  type TeamMember,
  type TeamMemberInput,
  TeamSchema,
  type AgentEvent,
  type AgentType,
  type CreateMissionInput,
  type EditPlanInput,
  type Plan,
  type PlanStep,
  ServerToDeviceEvents,
  type TaskDispatch,
  type TaskResult,
  TERMINAL_TASK_STATUSES,
  WebEvents,
} from '@adc/contracts';
import type { Mission, Prisma, Project, Task, TaskStatus, User } from '@adc/database';
import {
  assertAcyclic,
  buildFinalReport,
  buildPlanningInstructions,
  buildTaskInstructions,
  computeSchedule,
  deriveMissionStatus,
  buildOrchestratorInstructions,
  buildMemberPreamble,
  hardenDecision,
  memberLabel,
  type TeammateActivity,
  type WorkerInfo,
  hardenPlan,
  heuristicPlan,
  type RoundHistory,
  permissionForKind,
  planNeedsApproval,
  requiresLocalConfirmation,
  type RouteResult,
  type RoutingContext,
  routeStep,
  runningStatusFor,
  stepNeedsApproval,
  supportsKind,
} from '@adc/nexus';
import { assessRisk, maxRisk, redactSecrets, requiresHumanApproval, truncateMiddle } from '@adc/security';
import { config } from '../../config';
import { AuditService } from '../../common/audit.service';
import { NotificationsService } from '../../common/notifications.service';
import { PolicyService } from '../../common/policy.service';
import { PrismaService } from '../../common/prisma.service';
import { RealtimeService } from '../../common/realtime.service';
import { toAgentView, toAvailability } from '../agents/availability';
import { projectSettings } from '../projects/projects.controller';
import { userSettings } from '../users/users.controller';

const QUEUE = 'nexus-dispatch';
const PLAN_KEY = '__plan';
const MAX_EVENTS_PER_TASK = 4000;
const DISPATCH_ATTEMPTS = 40; // ~10 min aguardando o dispositivo (40 × 15s)

interface DispatchJob {
  taskId: string;
  idempotencyKey: string;
}

type MissionWithCtx = Mission & {
  project: Project;
  user: User;
  device: Prisma.DeviceGetPayload<{ include: { agents: true } }>;
};

/**
 * NEXUS Orchestrator (spec 5.3 e 8).
 * Coordena — nunca executa código. Toda execução acontece no Desktop Agent do próprio usuário.
 */
@Injectable()
export class NexusService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('NEXUS');
  private redis!: IORedis;
  private queue!: Queue<DispatchJob>;
  private worker!: Worker<DispatchJob>;
  private sweeper?: NodeJS.Timeout;
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly eventCounts = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditService,
    private readonly policy: PolicyService,
    private readonly notifications: NotificationsService,
  ) {}

  // =====================================================================
  // Infraestrutura (fila de despacho + watchdog)
  // =====================================================================

  onModuleInit() {
    this.redis = new IORedis(config.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: false });
    this.redis.on('error', (err) => this.logger.error(`Redis: ${err.message}`));
    this.queue = new Queue<DispatchJob>(QUEUE, { connection: this.redis });
    this.worker = new Worker<DispatchJob>(QUEUE, (job) => this.processDispatch(job.data), {
      connection: this.redis.duplicate({ maxRetriesPerRequest: null }),
      concurrency: 8,
    });
    this.worker.on('failed', (job, err) => {
      if (!job) return;
      const exhausted = job.attemptsMade >= (job.opts.attempts ?? 1) || err instanceof UnrecoverableError;
      if (exhausted) {
        void this.failTask(job.data.taskId, `Não foi possível entregar a tarefa ao Desktop Agent: ${err.message === 'DEVICE_OFFLINE' ? 'dispositivo offline por tempo prolongado' : err.message}`, false);
      }
    });
    this.sweeper = setInterval(() => void this.sweep().catch((e) => this.logger.error(`sweep: ${String(e)}`)), 30_000);
  }

  async onModuleDestroy() {
    if (this.sweeper) clearInterval(this.sweeper);
    await this.worker?.close();
    await this.queue?.close();
    this.redis?.disconnect();
  }

  async queueHealth() {
    const started = Date.now();
    const pong = await this.redis.ping().catch(() => null);
    const counts = await this.queue.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed').catch(() => null);
    return { redis: pong === 'PONG' ? 'up' : 'down', latencyMs: Date.now() - started, queue: counts };
  }

  /** Serializa operações por missão (evita condições de corrida no escalonamento). */
  private withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    this.locks.set(key, next);
    void next.finally(() => {
      if (this.locks.get(key) === next) this.locks.delete(key);
    }).catch(() => undefined);
    return next;
  }

  // =====================================================================
  // Criação e planejamento
  // =====================================================================

  private async loadMission(id: string): Promise<MissionWithCtx> {
    const m = await this.prisma.mission.findUnique({ where: { id }, include: { project: true, user: true, device: { include: { agents: true } } } });
    if (!m) throw new NotFoundException('Missão não encontrada.');
    return m;
  }

  private async routingContext(m: Pick<Mission, 'agentPreference' | 'reviewWithSecondAgent'>, user: User, project: Project, device: MissionWithCtx['device']): Promise<RoutingContext> {
    const policy = await this.policy.get();
    const online = device.status !== 'REVOKED' && this.realtime.isDeviceOnline(device.id);
    const views = device.agents.map((a) => toAgentView(a, online)).filter((v): v is NonNullable<typeof v> => Boolean(v));
    const settings = userSettings(user);
    const projSettings = projectSettings(project);
    return {
      agents: views.map(toAvailability),
      preference: m.agentPreference as RoutingContext['preference'],
      userDefault: settings.defaultAgent,
      autoSelectEnabled: settings.autoSelectAgent,
      allowed: policy.allowedAgents.filter((a) => projSettings.allowedAgents.includes(a)),
      reviewWithSecondAgent: m.reviewWithSecondAgent,
    };
  }

  async createMission(user: User, dto: CreateMissionInput): Promise<Mission> {
    const policy = await this.policy.get();
    const project = await this.prisma.project.findFirst({
      where: { id: dto.projectId, userId: user.id, removedAt: null },
      include: { device: { include: { agents: true } } },
    });
    if (!project) throw new NotFoundException('Projeto não encontrado.');
    const device = project.device;
    // Uso individual: cada pessoa só executa com as IAs (e assinaturas) do próprio computador.
    if (device.userId !== user.id) throw new ForbiddenException('Missões só podem usar as IAs do seu próprio computador.');
    if (device.status === 'REVOKED') throw new ForbiddenException('O dispositivo deste projeto foi revogado.');
    if (!this.realtime.isDeviceOnline(device.id)) {
      throw new ConflictException(`O computador "${device.name}" está offline. Abra o Desktop Agent para executar missões neste projeto.`);
    }
    if (device.paused) throw new ConflictException(`O Desktop Agent em "${device.name}" está pausado.`);

    const settings = userSettings(user);
    const mode = dto.mode ?? settings.defaultMode ?? policy.defaultMode;
    if (mode === 'AUTONOMOUS' && !policy.allowAutonomousMode) {
      throw new ForbiddenException('O modo autônomo está desabilitado pela política da empresa.');
    }
    if (dto.agentPreference === 'auto' && !settings.autoSelectAgent) {
      throw new BadRequestException('Habilite a seleção automática de agentes nas configurações para usar "auto".');
    }

    const draft = { agentPreference: dto.agentPreference, reviewWithSecondAgent: dto.reviewWithSecondAgent };
    const ctx = await this.routingContext(draft, user, project, device);
    let orchestratorAgent: AgentType | null = null;
    let orchestratorModel: string | null = null;
    let workerAgents: AgentType[] = [];
    let team: TeamMember[] = [];
    if (dto.planner === 'orchestrator') {
      const usable = ctx.agents.filter((a) => a.usable && ctx.allowed.includes(a.agent));
      const isUsable = (a: AgentType) => usable.some((u) => u.agent === a);
      const canLead = (a: AgentType) => usable.some((u) => u.agent === a && supportsKind(u.capabilities, 'ANALYZE'));
      const preferred = dto.orchestratorAgent ?? (settings.orchestrator && canLead(settings.orchestrator.agent) ? settings.orchestrator.agent : undefined);
      orchestratorAgent = preferred ?? AGENT_TYPES.find(canLead) ?? null;
      if (!orchestratorAgent || !canLead(orchestratorAgent)) {
        throw new UnprocessableEntityException(
          `${orchestratorAgent ? AGENT_LABELS[orchestratorAgent] : 'Nenhum agente'} não pode orquestrar: o orquestrador precisa estar autenticado e ter modo somente leitura garantido (ex.: Claude Code, Codex ou Copilot).`,
        );
      }
      orchestratorModel =
        dto.orchestratorModel !== undefined ? dto.orchestratorModel || null : settings.orchestrator?.agent === orchestratorAgent ? settings.orchestrator.model ?? null : null;

      if (dto.team?.length) {
        team = normalizeTeam(dto.team);
        const bad = team.filter((m) => !isUsable(m.agent));
        if (bad.length) {
          throw new UnprocessableEntityException(
            `Membro(s) indisponível(is) neste computador: ${bad.map((m) => `${roleLabel(m)} · ${AGENT_LABELS[m.agent]}`).join(', ')}. Instale/autentique a ferramenta ou remova o membro.`,
          );
        }
      } else {
        const base: TeamMemberInput[] = dto.workerAgents?.length
          ? dto.workerAgents.map((agent) => ({ agent, role: 'fullstack' as const }))
          : settings.team?.length
            ? settings.team
            : usable.map((u) => ({ agent: u.agent, role: 'fullstack' as const }));
        team = normalizeTeam(base.filter((m) => isUsable(m.agent)));
      }
      if (team.length === 0) throw new UnprocessableEntityException('Monte a equipe com pelo menos um membro disponível.');
      if (!team.some((m) => usable.some((u) => u.agent === m.agent && u.capabilities.workspaceWrite))) {
        throw new UnprocessableEntityException('A equipe precisa de pelo menos um membro capaz de editar arquivos.');
      }
      workerAgents = [...new Set(team.map((m) => m.agent))];
      if (dto.saveTeamAsDefault) {
        await this.prisma.user.update({
          where: { id: user.id },
          data: { settings: { ...settings, team, orchestrator: { agent: orchestratorAgent, model: orchestratorModel } } as unknown as Prisma.InputJsonValue },
        });
      }
    } else {
      const probe = routeStep({ kind: 'IMPLEMENT' }, ctx);
      const probeRead = routeStep({ kind: 'ANALYZE' }, ctx);
      if (!probe.ok && !probeRead.ok) throw new UnprocessableEntityException(probe.reason);
    }

    const isolate = (dto.isolate ?? projectSettings(project).isolateMissions) && project.isGitRepo;
    const firstLine = dto.prompt.split('\n').find((l) => l.trim()) ?? dto.prompt;
    const mission = await this.prisma.mission.create({
      data: {
        userId: user.id,
        projectId: project.id,
        deviceId: device.id,
        title: firstLine.trim().slice(0, 90) + (firstLine.trim().length > 90 ? '…' : ''),
        prompt: dto.prompt,
        mode,
        status: 'PLANNING',
        agentPreference: dto.agentPreference,
        planner: dto.planner,
        isolate,
        reviewWithSecondAgent: dto.reviewWithSecondAgent,
        orchestratorAgent,
        orchestratorModel,
        workerAgents,
        team: team.length ? (team as unknown as Prisma.InputJsonValue) : undefined,
        maxRounds: dto.maxRounds,
      },
    });
    await this.audit.log({
      actorId: user.id,
      deviceId: device.id,
      action: 'mission.created',
      resourceType: 'mission',
      resourceId: mission.id,
      metadata: {
        projectId: project.id,
        mode,
        planner: dto.planner,
        agentPreference: dto.agentPreference,
        isolate,
        orchestrator: orchestratorAgent ? { agent: orchestratorAgent, model: orchestratorModel } : undefined,
        team: team.length ? team.map((m) => ({ agent: m.agent, model: m.model, role: m.role })) : undefined,
      },
    });
    this.emitMission(mission);
    void this.withLock(mission.id, () => this.plan(mission.id)).catch((err) => this.failMission(mission.id, `Falha no planejamento: ${String(err instanceof Error ? err.message : err)}`));
    return mission;
  }

  private plannerCaps(ctx: RoutingContext, project: Project) {
    const usable = ctx.agents.filter((a) => a.usable && ctx.allowed.includes(a.agent));
    return {
      canReadOnly: usable.some((a) => supportsKind(a.capabilities, 'ANALYZE')),
      canWrite: usable.some((a) => supportsKind(a.capabilities, 'IMPLEMENT')),
      projectName: project.name,
      testCommandHint: projectSettings(project).testCommandHint,
      agentsSummary: usable.map((a) => `${AGENT_LABELS[a.agent]}${a.capabilities.readOnlyMode ? '' : ' (somente tarefas de escrita)'}`).join(', ') || 'nenhum',
    };
  }

  private async plan(missionId: string): Promise<void> {
    const m = await this.loadMission(missionId);
    if (m.planner === 'orchestrator') {
      await this.startRound(m);
      return;
    }
    const ctx = await this.routingContext(m, m.user, m.project, m.device);
    const caps = this.plannerCaps(ctx, m.project);

    if (m.planner === 'local-agent') {
      let route: RouteResult = routeStep({ kind: 'PLAN', needsStructuredOutput: true }, ctx);
      if (!route.ok) route = routeStep({ kind: 'PLAN' }, ctx);
      if (route.ok) {
        const task = await this.prisma.task.create({
          data: {
            missionId: m.id,
            userId: m.userId,
            projectId: m.projectId,
            deviceId: m.deviceId,
            key: PLAN_KEY,
            title: 'Planejamento NEXUS',
            description: `Gerar plano estruturado da missão usando ${AGENT_LABELS[route.agent]} em modo somente leitura.`,
            kind: 'PLAN',
            status: 'PLANNED',
            selectedAgent: route.agent,
            agentReason: route.reason,
            executionMode: m.mode,
            permission: 'read-only',
            position: -1,
            maxAttempts: 1,
            dependsOn: [],
            changedFiles: [],
          },
        });
        await this.addEvent(task, 'status', `NEXUS delegou o planejamento ao ${AGENT_LABELS[route.agent]} no seu computador.`);
        await this.enqueue(task);
        return;
      }
      await this.missionEvent(m.id, `Planejamento por agente local indisponível (${route.reason}). Usando planejador heurístico.`);
    }
    await this.materialize(m, heuristicPlan(m.prompt, caps), 'heuristic');
  }

  private async materialize(m: MissionWithCtx, plan: Plan, source: string): Promise<void> {
    const policy = await this.policy.get();
    const ctx = await this.routingContext(m, m.user, m.project, m.device);
    const order = assertAcyclic(plan.steps);
    const byKey = new Map(plan.steps.map((s) => [s.key, s]));
    const routes = new Map<string, RouteResult>();
    let implementer: AgentType | undefined;

    for (const key of order) {
      const step = byKey.get(key)!;
      const avoid = step.kind === 'REVIEW' ? implementer : undefined;
      let r: RouteResult = { ok: false, reason: '' };
      if (step.agent && ctx.autoSelectEnabled) r = routeStep({ kind: step.kind, pinnedAgent: step.agent }, ctx, { avoid });
      if (!r.ok) r = routeStep({ kind: step.kind }, ctx, { avoid });
      if (r.ok && permissionForKind(step.kind) === 'workspace-write' && !implementer) implementer = r.agent;
      routes.set(key, r);
    }

    await this.prisma.task.createMany({
      data: plan.steps.map((step: PlanStep, index) => {
        const r = routes.get(step.key)!;
        return {
          missionId: m.id,
          userId: m.userId,
          projectId: m.projectId,
          deviceId: m.deviceId,
          key: step.key,
          title: step.title,
          description: step.description,
          kind: step.kind,
          status: (r.ok ? 'PLANNED' : 'BACKLOG') as TaskStatus,
          selectedAgent: r.ok ? r.agent : null,
          agentReason: r.reason,
          executionMode: m.mode,
          risk: step.risk,
          requiresApproval: step.requiresApproval,
          needsApproval: stepNeedsApproval(m.mode, step),
          dependsOn: step.dependsOn,
          position: index,
          permission: permissionForKind(step.kind),
          maxAttempts: policy.maxTaskAttempts,
          changedFiles: [],
        };
      }),
    });

    const failures = [...routes.entries()].filter(([, r]) => !r.ok);
    await this.prisma.mission.update({ where: { id: m.id }, data: { planSummary: plan.summary, planSource: source } });
    await this.missionEvent(m.id, `Plano criado (${source}) com ${plan.steps.length} etapa(s).`);

    if (failures.length > 0) {
      const reasons = failures.map(([k, r]) => `• ${byKey.get(k)!.title}: ${(r as { reason: string }).reason}`).join('\n');
      await this.failMission(m.id, `Nenhum agente compatível para todas as etapas. Nada foi executado.\n${reasons}`);
      return;
    }

    if (planNeedsApproval(m.mode, plan.steps)) {
      await this.prisma.mission.update({ where: { id: m.id }, data: { status: 'AWAITING_PLAN_APPROVAL' } });
      const approval = await this.prisma.approval.create({
        data: {
          userId: m.userId,
          missionId: m.id,
          requestedBy: 'NEXUS',
          action: 'PLAN',
          risk: plan.steps.reduce((acc, s) => maxRisk(acc, s.risk), 'LOW' as PlanStep['risk']),
          title: `Aprovar plano: ${m.title}`,
          reason: plan.summary,
        },
      });
      this.realtime.toUser(m.userId, WebEvents.approvalRequested, { approvalId: approval.id, missionId: m.id });
      await this.notifications.notify(m.userId, 'warning', 'Plano aguardando aprovação', m.title, `/missions/${m.id}`);
    } else {
      await this.prisma.mission.update({ where: { id: m.id }, data: { status: 'RUNNING', startedAt: new Date() } });
      await this.advanceLocked(m.id);
    }
    this.emitMission({ id: m.id, userId: m.userId });
  }

  // =====================================================================
  // Modo orquestrador: uma IA comanda, as demais executam (rodadas)
  // =====================================================================

  private async startRound(m: Mission): Promise<void> {
    const round = m.round + 1;
    await this.prisma.mission.update({ where: { id: m.id }, data: { round } });
    const label = AGENT_LABELS[m.orchestratorAgent as AgentType] ?? 'Orquestrador';
    const task = await this.prisma.task.create({
      data: {
        missionId: m.id,
        userId: m.userId,
        projectId: m.projectId,
        deviceId: m.deviceId,
        key: `__orch-${round}`,
        title: `Orquestrador · rodada ${round}`,
        description: round === 1 ? 'Entender a missão, inspecionar o projeto e delegar o primeiro lote de trabalho.' : `Avaliar o trabalho da rodada ${round - 1} e decidir o próximo passo.`,
        kind: 'PLAN',
        status: 'PLANNED',
        selectedAgent: m.orchestratorAgent,
        agentReason: 'Orquestrador escolhido para comandar a missão.',
        executionMode: m.mode,
        permission: 'read-only',
        position: round * 100 - 1,
        maxAttempts: 1,
        dependsOn: [],
        changedFiles: [],
      },
    });
    await this.addEvent(task, 'status', round === 1 ? `${label} assumiu o comando da missão.` : `${label} está avaliando os resultados da rodada ${round - 1}…`);
    this.emitMission(m);
    await this.enqueue(task);
  }

  /** Equipe da missão (missões antigas: um membro full-stack por agente executor). */
  private missionTeam(m: Pick<Mission, 'team' | 'workerAgents'>): TeamMember[] {
    const parsed = m.team ? TeamSchema.safeParse(m.team) : null;
    if (parsed?.success) return normalizeTeam(parsed.data);
    return normalizeTeam(m.workerAgents.filter((a): a is AgentType => (AGENT_TYPES as readonly string[]).includes(a)).map((agent) => ({ agent, role: 'fullstack' as const })));
  }

  /** Membros utilizáveis agora, com as capacidades reais detectadas no computador do usuário. */
  private async teamWorkers(m: MissionWithCtx): Promise<WorkerInfo[]> {
    const ctx = await this.routingContext(m, m.user, m.project, m.device);
    return this.missionTeam(m).flatMap((member) => {
      const a = ctx.agents.find((x) => x.agent === member.agent && x.usable && ctx.allowed.includes(x.agent));
      return a ? [{ member, capabilities: a.capabilities }] : [];
    });
  }

  private async orchestratorHistory(m: Mission): Promise<RoundHistory[]> {
    const tasks = await this.prisma.task.findMany({ where: { missionId: m.id }, orderBy: { position: 'asc' } });
    const history: RoundHistory[] = [];
    for (let r = 1; r < m.round; r++) {
      const orch = tasks.find((t) => t.key === `__orch-${r}`);
      const decision = (orch?.result as { structured?: { thinking?: string; message?: string } } | null)?.structured;
      history.push({
        round: r,
        thinking: decision?.thinking ?? orch?.error ?? '(sem decisão registrada)',
        message: decision?.message ?? '',
        tasks: tasks
          .filter((t) => t.key.startsWith(`r${r}-`))
          .map((t) => ({
            title: t.title,
            agent: t.selectedAgent as AgentType | null,
            member: t.memberId ? `${t.memberId} (${t.role ?? 'membro'})` : null,
            kind: t.kind,
            status: t.status,
            summary: t.summary,
            error: t.error,
            changedFiles: t.changedFiles,
          })),
      });
    }
    return history;
  }

  private async handleOrchestratorDecision(task: Task, result: TaskResult) {
    const m = await this.loadMission(task.missionId);
    if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(m.status)) return;
    const label = AGENT_LABELS[m.orchestratorAgent as AgentType] ?? 'Orquestrador';
    const workers = await this.teamWorkers(m);
    let parsed: ReturnType<typeof hardenDecision>;
    try {
      parsed = hardenDecision(result.structured, m.round, workers);
    } catch (err) {
      await this.addEvent(task, 'error', `Decisão do orquestrador fora do formato esperado (${String(err instanceof Error ? err.message : err).slice(0, 300)}).`);
      if (m.round < m.maxRounds) await this.startRound(m);
      else await this.failMission(m.id, 'O orquestrador não conseguiu produzir uma decisão válida.');
      return;
    }
    const { decision, tasks } = parsed;
    await this.addEvent(task, 'thinking', decision.thinking);
    if (decision.status === 'continue') await this.addEvent(task, 'message', decision.message);
    for (const t of tasks) await this.addEvent(task, 'tool', `Delegou para ${t.member ? memberLabel(t.member) : AGENT_LABELS[t.agent]}: ${t.title}`);

    if (decision.status !== 'continue' || tasks.length === 0) {
      await this.addEvent(task, 'result', decision.status === 'blocked' ? `${label} declarou a missão bloqueada.` : `${label} concluiu a missão.`);
      await this.finalize(m.id, decision.status === 'blocked' ? 'FAILED' : 'COMPLETED', decision.status === 'blocked' ? decision.message.slice(0, 4000) : undefined, decision.message);
      return;
    }

    const policy = await this.policy.get();
    let index = 0;
    for (const t of tasks) {
      const r: RouteResult = t.member
        ? { ok: true, agent: t.member.agent, reason: t.reassigned ?? `Delegado por ${label} a ${memberLabel(t.member)}.` }
        : { ok: false, reason: t.reassigned ?? 'Nenhum membro da equipe pode executar esta tarefa.' };
      if (t.reassigned) await this.addEvent(task, 'status', t.reassigned);
      const created = await this.prisma.task.create({
        data: {
          missionId: m.id,
          userId: m.userId,
          projectId: m.projectId,
          deviceId: m.deviceId,
          key: t.key,
          title: t.title,
          description: t.instructions,
          kind: t.kind,
          status: r.ok ? 'PLANNED' : 'FAILED',
          error: r.ok ? null : r.reason,
          completedAt: r.ok ? null : new Date(),
          selectedAgent: r.ok ? r.agent : null,
          agentReason: r.reason,
          memberId: t.member?.id ?? null,
          model: t.member?.model ?? null,
          role: t.member ? roleLabel(t.member) : null,
          scope: t.files,
          executionMode: m.mode,
          risk: t.risk,
          requiresApproval: t.requiresApproval,
          needsApproval: stepNeedsApproval(m.mode, t),
          dependsOn: t.dependsOn,
          position: m.round * 100 + index++,
          permission: permissionForKind(t.kind),
          maxAttempts: policy.maxTaskAttempts,
          changedFiles: [],
        },
      });
      this.emitTask(created);
    }
    await this.prisma.mission.update({
      where: { id: m.id },
      data: { status: 'RUNNING', startedAt: m.startedAt ?? new Date(), planSummary: decision.thinking.slice(0, 2000), planSource: `orchestrator:${m.orchestratorAgent}` },
    });
    this.emitMission(m);
    await this.advanceLocked(m.id);
  }

  private async handlePlanResult(task: Task, result: TaskResult) {
    const m = await this.loadMission(task.missionId);
    if (m.status !== 'PLANNING') return;
    let plan: Plan;
    let source = `local-agent:${task.selectedAgent}`;
    try {
      plan = hardenPlan(result.structured);
    } catch (err) {
      const ctx = await this.routingContext(m, m.user, m.project, m.device);
      await this.addEvent(task, 'error', `Plano retornado pelo agente é inválido (${String(err instanceof Error ? err.message : err).slice(0, 300)}). Usando planejador heurístico.`);
      plan = heuristicPlan(m.prompt, this.plannerCaps(ctx, m.project));
      source = 'heuristic-fallback';
    }
    await this.materialize(m, plan, source);
  }

  // =====================================================================
  // Escalonamento
  // =====================================================================

  advance(missionId: string): Promise<void> {
    return this.withLock(missionId, () => this.advanceLocked(missionId));
  }

  private async advanceLocked(missionId: string): Promise<void> {
    const policy = await this.policy.get();
    const mission = await this.prisma.mission.findUnique({ where: { id: missionId }, include: { tasks: true } });
    if (!mission || !['RUNNING', 'AWAITING_APPROVAL'].includes(mission.status)) return;
    const tasks = mission.tasks.filter((t) => t.kind !== 'PLAN');

    const decision = computeSchedule(
      tasks.map((t) => ({ id: t.id, key: t.key, kind: t.kind, status: t.status, dependsOn: t.dependsOn, needsApproval: t.needsApproval, approved: t.approved, scope: t.scope })),
      { maxParallel: policy.maxParallelTasksPerDevice },
    );

    for (const c of decision.cancel) {
      const t = await this.prisma.task.update({ where: { id: c.id }, data: { status: 'CANCELLED', error: c.reason, completedAt: new Date() } });
      await this.addEvent(t, 'status', `Cancelada: ${c.reason}`);
      this.emitTask(t);
    }

    for (const id of decision.requestApproval) {
      const t = await this.prisma.task.update({ where: { id }, data: { status: 'AWAITING_APPROVAL' } });
      const approval = await this.prisma.approval.create({
        data: {
          userId: t.userId,
          missionId: t.missionId,
          taskId: t.id,
          requestedBy: 'NEXUS',
          action: t.risk === 'CRITICAL' || t.requiresApproval ? 'CRITICAL_OPERATION' : 'TASK_EXECUTION',
          risk: t.risk,
          title: `Executar etapa: ${t.title}`,
          reason: truncateMiddle(t.description, 1500),
        },
      });
      await this.addEvent(t, 'status', 'Aguardando aprovação humana antes de executar.');
      this.realtime.toUser(t.userId, WebEvents.approvalRequested, { approvalId: approval.id, missionId: t.missionId, taskId: t.id });
      await this.notifications.notify(t.userId, 'warning', 'Aprovação necessária', `${t.title} — ${mission.title}`, `/missions/${t.missionId}`);
      this.emitTask(t);
    }

    for (const id of decision.dispatch) {
      const t = tasks.find((x) => x.id === id)!;
      await this.enqueue(t);
    }

    if (mission.planner === 'orchestrator') {
      // Rodada concluída → o orquestrador avalia e decide a próxima. Falhas de executores
      // não derrubam a missão: o orquestrador as vê e decide (corrigir, redirecionar, encerrar).
      const all = await this.prisma.task.findMany({ where: { missionId }, select: { key: true, kind: true, status: true } });
      const orchActive = all.some((t) => t.kind === 'PLAN' && !TERMINAL_TASK_STATUSES.includes(t.status));
      const roundTasks = all.filter((t) => t.key.startsWith(`r${mission.round}-`));
      if (!orchActive && roundTasks.every((t) => TERMINAL_TASK_STATUSES.includes(t.status))) {
        if (mission.round >= mission.maxRounds) {
          await this.finalize(missionId, 'COMPLETED', undefined, `Limite de ${mission.maxRounds} rodadas atingido. Revise o estado final antes de integrar.`);
        } else {
          await this.startRound(mission);
        }
        return;
      }
      const waiting = roundTasks.some((t) => t.status === 'AWAITING_APPROVAL') && !roundTasks.some((t) => ACTIVE_TASK_STATUSES.includes(t.status));
      const next = waiting ? 'AWAITING_APPROVAL' : 'RUNNING';
      if (next !== mission.status) {
        await this.prisma.mission.update({ where: { id: missionId }, data: { status: next } });
        this.emitMission(mission);
      }
      return;
    }

    const fresh = await this.prisma.task.findMany({ where: { missionId, kind: { not: 'PLAN' } }, select: { status: true } });
    const next = deriveMissionStatus(fresh);
    if (next && ['COMPLETED', 'FAILED', 'CANCELLED'].includes(next)) {
      await this.finalize(missionId, next as 'COMPLETED' | 'FAILED' | 'CANCELLED');
    } else if (next && next !== mission.status) {
      await this.prisma.mission.update({ where: { id: missionId }, data: { status: next } });
      this.emitMission(mission);
    }
  }

  private async enqueue(task: Task): Promise<void> {
    const attempt = task.attempt + 1;
    const idempotencyKey = `${task.id}-${attempt}`;
    const t = await this.prisma.task.update({
      where: { id: task.id },
      data: { status: 'QUEUED', attempt, idempotencyKey, queuedAt: new Date(), error: null },
    });
    await this.addEvent(t, 'status', attempt > 1 ? `Na fila (tentativa ${attempt}/${t.maxAttempts}).` : 'Na fila para o Desktop Agent.');
    this.emitTask(t);
    await this.queue.add(
      'dispatch',
      { taskId: t.id, idempotencyKey },
      { jobId: idempotencyKey, attempts: DISPATCH_ATTEMPTS, backoff: { type: 'fixed', delay: 15_000 }, removeOnComplete: 1000, removeOnFail: 1000 },
    );
  }

  /** Worker BullMQ: entrega idempotente da tarefa ao Desktop Agent correto. */
  private async processDispatch(job: DispatchJob): Promise<void> {
    const task = await this.prisma.task.findUnique({ where: { id: job.taskId }, include: { mission: true, project: true } });
    if (!task || task.idempotencyKey !== job.idempotencyKey || task.status !== 'QUEUED') return; // já tratado
    const missionActive = ['RUNNING', 'AWAITING_APPROVAL'].includes(task.mission.status) || (task.kind === 'PLAN' && task.mission.status === 'PLANNING');
    if (!missionActive) return;
    if (!task.selectedAgent) throw new UnrecoverableError('Tarefa sem agente selecionado');

    if (!this.realtime.isDeviceOnline(task.deviceId)) throw new Error('DEVICE_OFFLINE');

    const payload = await this.buildDispatch(task);
    const ack = await this.realtime.toDeviceWithAck(task.deviceId, ServerToDeviceEvents.taskDispatch, payload, 20_000);
    if (!ack.ok) {
      if (['DEVICE_OFFLINE', 'ACK_TIMEOUT', 'BUSY', 'PAUSED'].includes(ack.error)) throw new Error(ack.error);
      throw new UnrecoverableError(`Desktop Agent recusou a tarefa: ${ack.error}`);
    }
    const running = await this.prisma.task.updateMany({
      where: { id: task.id, status: 'QUEUED', idempotencyKey: job.idempotencyKey },
      data: { status: task.kind === 'PLAN' ? 'RUNNING' : runningStatusFor(task.kind), startedAt: new Date() },
    });
    if (running.count) {
      const t = await this.prisma.task.findUniqueOrThrow({ where: { id: task.id } });
      await this.addEvent(t, 'status', `Entregue ao Desktop Agent — executando com ${AGENT_LABELS[task.selectedAgent as AgentType] ?? task.selectedAgent}.`);
      this.emitTask(t);
    }
  }

  private async buildDispatch(task: Task & { mission: Mission; project: Project }): Promise<TaskDispatch> {
    const policy = await this.policy.get();
    const m = task.mission;
    let instructions: string;
    const isOrchestrator = task.kind === 'PLAN' && task.key.startsWith('__orch-');
    if (isOrchestrator) {
      const full = await this.loadMission(m.id);
      instructions = buildOrchestratorInstructions({
        missionPrompt: m.prompt,
        projectName: task.project.name,
        orchestrator: m.orchestratorAgent as AgentType,
        orchestratorModel: m.orchestratorModel,
        workers: await this.teamWorkers(full),
        round: m.round,
        maxRounds: m.maxRounds,
        history: await this.orchestratorHistory(m),
        testCommandHint: projectSettings(task.project).testCommandHint,
        isolatedBranch: m.isolate ? `nexus/${m.id.slice(-16)}` : null,
      });
    } else if (task.kind === 'PLAN') {
      const full = await this.loadMission(m.id);
      const ctx = await this.routingContext(full, full.user, full.project, full.device);
      instructions = buildPlanningInstructions(m.prompt, this.plannerCaps(ctx, task.project));
    } else {
      const deps = await this.prisma.task.findMany({ where: { missionId: m.id, key: { in: task.dependsOn }, status: 'COMPLETED' }, orderBy: { position: 'asc' } });
      instructions = buildTaskInstructions({
        missionPrompt: m.prompt,
        planSummary: m.planSummary,
        step: { title: task.title, description: task.description, kind: task.kind },
        project: { name: task.project.name, testCommandHint: projectSettings(task.project).testCommandHint },
        dependencies: deps.map((d) => ({
          title: d.title,
          agent: d.selectedAgent as AgentType | null,
          summary: d.summary ?? '',
          changedFiles: d.changedFiles,
          diffStat: ((d.result as Record<string, unknown> | null)?.diffStat as string | undefined) ?? null,
        })),
      });
      if (m.planner === 'orchestrator') {
        const team = this.missionTeam(m);
        const member = team.find((x) => x.id === task.memberId) ?? null;
        const siblings = await this.prisma.task.findMany({
          where: { missionId: m.id, id: { not: task.id }, kind: { not: 'PLAN' }, status: { in: [...ACTIVE_TASK_STATUSES] } },
        });
        const teammates: TeammateActivity[] = siblings.map((s) => {
          const sm = team.find((x) => x.id === s.memberId);
          return { member: sm ? memberLabel(sm) : AGENT_LABELS[s.selectedAgent as AgentType] ?? 'colega', title: s.title, files: s.scope };
        });
        instructions = `${buildMemberPreamble({ orchestrator: m.orchestratorAgent as AgentType, member, files: task.scope, teammates })}\n\n${instructions}`;
      }
    }
    const team = m.planner === 'orchestrator' ? this.missionTeam(m) : [];
    const member = team.find((x) => x.id === task.memberId);
    return {
      taskId: task.id,
      missionId: m.id,
      idempotencyKey: task.idempotencyKey!,
      attempt: task.attempt,
      projectId: task.projectId,
      agent: task.selectedAgent as AgentType,
      kind: task.kind,
      title: task.title,
      instructions,
      permission: task.permission as TaskDispatch['permission'],
      risk: task.risk,
      // O orquestrador lê o mesmo worktree dos executores para conferir o trabalho deles.
      isolation: { mode: m.isolate && (task.kind !== 'PLAN' || isOrchestrator) ? 'worktree' : 'none', key: m.id },
      timeoutSec: policy.maxTaskDurationMinutes * 60,
      structuredOutput: isOrchestrator ? 'orchestrator' : task.kind === 'PLAN' ? 'plan' : null,
      requireLocalConfirmation: requiresLocalConfirmation(task),
      model: isOrchestrator ? m.orchestratorModel : task.model,
      member: isOrchestrator
        ? { id: 'orchestrator', label: `Orquestrador · ${AGENT_LABELS[m.orchestratorAgent as AgentType] ?? ''}${m.orchestratorModel ? ` (${m.orchestratorModel})` : ''}` }
        : member
          ? { id: member.id, label: memberLabel(member) }
          : null,
      scope: task.scope,
    };
  }

  // =====================================================================
  // Eventos vindos do Desktop Agent (já autenticados pelo gateway)
  // =====================================================================

  private async ownedActiveTask(deviceId: string, taskId: string) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task || task.deviceId !== deviceId) {
      this.logger.warn(`Evento de tarefa rejeitado: ${taskId} não pertence ao dispositivo ${deviceId}`);
      await this.audit.log({ actorType: 'device', deviceId, action: 'security.task_scope_violation', resourceType: 'task', resourceId: taskId, outcome: 'denied' });
      return null;
    }
    if (TERMINAL_TASK_STATUSES.includes(task.status)) return null;
    return task;
  }

  async onTaskProgress(deviceId: string, taskId: string, events: AgentEvent[]) {
    const task = await this.ownedActiveTask(deviceId, taskId);
    if (!task) return;
    const count = this.eventCounts.get(taskId) ?? 0;
    const persist = events.filter((e) => e.kind !== 'thinking' || count < MAX_EVENTS_PER_TASK / 2).slice(0, Math.max(0, MAX_EVENTS_PER_TASK - count));
    if (persist.length) {
      await this.prisma.taskEvent.createMany({
        data: persist.map((e) => ({ taskId, eventType: e.kind, message: redactSecrets(e.text).slice(0, 8000), metadata: (e.meta ?? undefined) as Prisma.InputJsonValue | undefined, createdAt: new Date(e.ts) })),
      });
      this.eventCounts.set(taskId, count + persist.length);
    }
    this.realtime.toUser(task.userId, WebEvents.taskEvent, { taskId, missionId: task.missionId, events: events.map((e) => ({ ...e, text: redactSecrets(e.text) })) });
  }

  async onLocalApproval(deviceId: string, taskId: string, reason: string) {
    const task = await this.ownedActiveTask(deviceId, taskId);
    if (!task) return;
    await this.addEvent(task, 'status', `Aguardando confirmação no computador do usuário: ${reason}`);
    await this.notifications.notify(task.userId, 'warning', 'Confirme no seu computador', `${task.title}: ${reason}`, `/missions/${task.missionId}`);
  }

  async onTaskCompleted(deviceId: string, taskId: string, result: TaskResult) {
    const task = await this.ownedActiveTask(deviceId, taskId);
    if (!task) return;
    await this.withLock(task.missionId, async () => {
      const summary = redactSecrets(result.summary);
      const t = await this.prisma.task.update({
        where: { id: taskId },
        data: {
          status: 'COMPLETED',
          summary,
          result: { ...result, summary: undefined, structured: task.key.startsWith('__orch-') ? result.structured : undefined } as unknown as Prisma.InputJsonValue,
          changedFiles: result.changedFiles,
          branch: result.branch ?? null,
          costUsd: result.costUsd ?? null,
          durationMs: Math.round(result.durationMs),
          completedAt: new Date(),
          error: null,
        },
      });
      this.eventCounts.delete(taskId);
      await this.addEvent(t, 'result', `Concluída em ${Math.round(result.durationMs / 1000)}s${result.changedFiles.length ? ` · ${result.changedFiles.length} arquivo(s) alterado(s)` : ''}.`);
      this.emitTask(t);
      if (t.kind === 'PLAN' && t.key.startsWith('__orch-')) await this.handleOrchestratorDecision(t, result);
      else if (t.kind === 'PLAN') await this.handlePlanResult(t, result);
      else await this.advanceLocked(t.missionId);
    });
  }

  async onTaskFailed(deviceId: string, taskId: string, error: string, retryable: boolean, cancelled: boolean) {
    const task = await this.ownedActiveTask(deviceId, taskId);
    if (!task) return;
    await this.withLock(task.missionId, () => this.failTaskLocked(task, error, retryable, cancelled));
  }

  private async failTask(taskId: string, error: string, retryable: boolean) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task || TERMINAL_TASK_STATUSES.includes(task.status)) return;
    await this.withLock(task.missionId, () => this.failTaskLocked(task, error, retryable, false));
  }

  private async failTaskLocked(task: Task, error: string, retryable: boolean, cancelled: boolean) {
    const message = redactSecrets(error).slice(0, 4000);
    this.eventCounts.delete(task.id);
    if (!cancelled && retryable && task.attempt < task.maxAttempts && task.kind !== 'PLAN') {
      const t = await this.prisma.task.update({ where: { id: task.id }, data: { status: 'PLANNED', error: message } });
      await this.addEvent(t, 'error', `Falha recuperável: ${message}. Nova tentativa será feita (${t.attempt}/${t.maxAttempts}).`);
      this.emitTask(t);
      await this.advanceLocked(t.missionId);
      return;
    }
    const t = await this.prisma.task.update({
      where: { id: task.id },
      data: { status: cancelled ? 'CANCELLED' : 'FAILED', error: message, completedAt: new Date() },
    });
    await this.addEvent(t, 'error', cancelled ? `Cancelada: ${message}` : `Falhou: ${message}`);
    this.emitTask(t);
    if (t.kind === 'PLAN' && t.key.startsWith('__orch-')) {
      if (!cancelled) await this.failMission(t.missionId, `O orquestrador falhou: ${message}`);
      return;
    }
    if (t.kind === 'PLAN') {
      const m = await this.loadMission(t.missionId);
      if (m.status === 'PLANNING') {
        const ctx = await this.routingContext(m, m.user, m.project, m.device);
        await this.missionEvent(m.id, 'Planejamento pelo agente local falhou. Usando planejador heurístico.');
        await this.materialize(m, heuristicPlan(m.prompt, this.plannerCaps(ctx, m.project)), 'heuristic-fallback');
      }
      return;
    }
    await this.advanceLocked(t.missionId);
  }

  /** Reconciliação após reconexão: tarefas que o servidor julga ativas mas o dispositivo não executa mais. */
  async onTaskSync(deviceId: string, running: string[]) {
    const active = await this.prisma.task.findMany({ where: { deviceId, status: { in: ['RUNNING', 'IN_REVIEW', 'TESTING'] } } });
    for (const t of active) {
      if (!running.includes(t.id)) {
        await this.failTask(t.id, 'O processo local não está mais em execução (Desktop Agent reiniciado ou processo encerrado).', true);
      }
    }
  }

  async onEmergencyStop(deviceId: string, taskIds: string[]) {
    for (const id of taskIds) {
      const t = await this.ownedActiveTask(deviceId, id);
      if (t) await this.withLock(t.missionId, () => this.failTaskLocked(t, 'Parada de emergência acionada no computador do usuário', false, true));
    }
  }

  // =====================================================================
  // Ações do usuário
  // =====================================================================

  async getOwnedMission(user: User, id: string) {
    const m = await this.prisma.mission.findUnique({ where: { id } });
    if (!m || (m.userId !== user.id && user.role !== 'ADMIN' && user.role !== 'AUDITOR')) throw new NotFoundException('Missão não encontrada.');
    return m;
  }

  async cancelMission(user: User, id: string) {
    const m = await this.getOwnedMission(user, id);
    if (m.userId !== user.id) throw new ForbiddenException('Apenas o responsável pode cancelar a missão.');
    if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(m.status)) throw new BadRequestException('A missão já foi encerrada.');
    await this.withLock(id, async () => {
      const tasks = await this.prisma.task.findMany({ where: { missionId: id } });
      for (const t of tasks) {
        if (ACTIVE_TASK_STATUSES.includes(t.status)) this.realtime.toDevice(t.deviceId, ServerToDeviceEvents.taskCancel, { taskId: t.id });
      }
      await this.prisma.task.updateMany({ where: { missionId: id, status: { notIn: ['COMPLETED', 'FAILED', 'CANCELLED'] } }, data: { status: 'CANCELLED', error: 'Missão cancelada pelo usuário', completedAt: new Date() } });
      await this.prisma.approval.updateMany({ where: { missionId: id, status: 'PENDING' }, data: { status: 'EXPIRED', decidedAt: new Date() } });
      await this.finalize(id, 'CANCELLED');
    });
    await this.audit.log({ actorId: user.id, action: 'mission.cancelled', resourceType: 'mission', resourceId: id });
    return { ok: true };
  }

  async cancelTask(user: User, taskId: string) {
    const task = await this.prisma.task.findFirst({ where: { id: taskId, userId: user.id } });
    if (!task) throw new NotFoundException('Tarefa não encontrada.');
    if (TERMINAL_TASK_STATUSES.includes(task.status)) throw new BadRequestException('A tarefa já foi encerrada.');
    if (ACTIVE_TASK_STATUSES.includes(task.status)) this.realtime.toDevice(task.deviceId, ServerToDeviceEvents.taskCancel, { taskId });
    await this.prisma.approval.updateMany({ where: { taskId, status: 'PENDING' }, data: { status: 'EXPIRED', decidedAt: new Date() } });
    await this.withLock(task.missionId, () => this.failTaskLocked(task, 'Cancelada pelo usuário', false, true));
    await this.audit.log({ actorId: user.id, action: 'task.cancelled', resourceType: 'task', resourceId: taskId });
    return { ok: true };
  }

  async decideApproval(user: User, approvalId: string, approve: boolean, comment?: string) {
    const approval = await this.prisma.approval.findUnique({ where: { id: approvalId } });
    if (!approval || approval.userId !== user.id) throw new NotFoundException('Aprovação não encontrada.');
    if (approval.status !== 'PENDING') throw new BadRequestException('Esta aprovação já foi decidida.');
    if (user.role === 'AUDITOR') throw new ForbiddenException('Auditores não aprovam execuções.');

    const missionId = approval.missionId!;
    await this.withLock(missionId, async () => {
      const decided = await this.prisma.approval.updateMany({
        where: { id: approvalId, status: 'PENDING' },
        data: { status: approve ? 'APPROVED' : 'REJECTED', approvedBy: user.id, decidedAt: new Date(), comment },
      });
      if (!decided.count) return;
      if (approval.action === 'PLAN') {
        if (approve) {
          await this.prisma.mission.update({ where: { id: missionId }, data: { status: 'RUNNING', startedAt: new Date() } });
          await this.missionEvent(missionId, 'Plano aprovado pelo usuário.');
          await this.advanceLocked(missionId);
        } else {
          await this.prisma.task.updateMany({ where: { missionId, status: { notIn: ['COMPLETED', 'FAILED', 'CANCELLED'] } }, data: { status: 'CANCELLED', error: 'Plano rejeitado', completedAt: new Date() } });
          await this.finalize(missionId, 'CANCELLED', 'Plano rejeitado pelo usuário.');
        }
      } else if (approval.taskId) {
        const t = await this.prisma.task.findUniqueOrThrow({ where: { id: approval.taskId } });
        if (approve) {
          await this.prisma.task.update({ where: { id: t.id }, data: { approved: true } });
          await this.addEvent(t, 'status', 'Execução aprovada pelo usuário.');
        } else {
          await this.prisma.task.update({ where: { id: t.id }, data: { status: 'CANCELLED', error: 'Execução rejeitada pelo usuário', completedAt: new Date() } });
          await this.addEvent(t, 'status', 'Execução rejeitada pelo usuário.');
        }
        await this.advanceLocked(missionId);
      }
    });
    await this.audit.log({
      actorId: user.id,
      action: approve ? 'approval.approved' : 'approval.rejected',
      resourceType: 'approval',
      resourceId: approvalId,
      metadata: { action: approval.action, missionId, taskId: approval.taskId, risk: approval.risk, comment },
    });
    this.realtime.toUser(user.id, WebEvents.approvalDecided, { approvalId, missionId });
    this.emitMission({ id: missionId, userId: user.id });
    return { ok: true };
  }

  async approveTask(user: User, taskId: string, approve: boolean, comment?: string) {
    const approval = await this.prisma.approval.findFirst({ where: { taskId, userId: user.id, status: 'PENDING' } });
    if (!approval) throw new NotFoundException('Não há aprovação pendente para esta tarefa.');
    return this.decideApproval(user, approval.id, approve, comment);
  }

  async editPlan(user: User, missionId: string, dto: EditPlanInput) {
    const m = await this.loadMission(missionId);
    if (m.userId !== user.id) throw new NotFoundException('Missão não encontrada.');
    if (m.status !== 'AWAITING_PLAN_APPROVAL') throw new BadRequestException('O plano só pode ser editado enquanto aguarda aprovação.');
    const ctx = await this.routingContext(m, m.user, m.project, m.device);

    await this.withLock(missionId, async () => {
      for (const change of dto.steps) {
        const t = await this.prisma.task.findFirst({ where: { id: change.taskId, missionId } });
        if (!t || t.kind === 'PLAN') continue;
        if (change.remove) {
          const others = await this.prisma.task.findMany({ where: { missionId, dependsOn: { has: t.key } } });
          for (const o of others) {
            const deps = [...new Set([...o.dependsOn.filter((d) => d !== t.key), ...t.dependsOn])];
            await this.prisma.task.update({ where: { id: o.id }, data: { dependsOn: deps } });
          }
          await this.prisma.task.delete({ where: { id: t.id } });
          continue;
        }
        const title = change.title ?? t.title;
        const description = change.description ?? t.description;
        const assessment = assessRisk(`${title}\n${description}`);
        const risk = maxRisk(t.risk, assessment.risk);
        const requiresApproval = t.requiresApproval || requiresHumanApproval(assessment);
        let selectedAgent = t.selectedAgent;
        let agentReason = t.agentReason;
        if (change.agent) {
          const r = routeStep({ kind: t.kind, pinnedAgent: change.agent }, ctx);
          if (!r.ok) throw new BadRequestException(r.reason);
          selectedAgent = r.agent;
          agentReason = r.reason;
        }
        await this.prisma.task.update({
          where: { id: t.id },
          data: { title, description, risk, requiresApproval, selectedAgent, agentReason, needsApproval: stepNeedsApproval(m.mode, { kind: t.kind, risk, requiresApproval }) },
        });
      }
      const remaining = await this.prisma.task.count({ where: { missionId, kind: { not: 'PLAN' } } });
      if (remaining === 0) throw new BadRequestException('O plano precisa de pelo menos uma etapa.');
    });
    await this.audit.log({ actorId: user.id, action: 'mission.plan_edited', resourceType: 'mission', resourceId: missionId, metadata: { changes: dto.steps.length } });
    this.emitMission(m);
    return { ok: true };
  }

  async retryMission(user: User, missionId: string) {
    const m = await this.loadMission(missionId);
    if (m.userId !== user.id) throw new NotFoundException('Missão não encontrada.');
    if (!['FAILED', 'CANCELLED'].includes(m.status)) throw new BadRequestException('Somente missões com falha ou canceladas podem ser retomadas.');
    if (!this.realtime.isDeviceOnline(m.deviceId)) throw new ConflictException('O dispositivo está offline.');
    if (m.planner === 'orchestrator') {
      await this.withLock(missionId, async () => {
        await this.prisma.mission.update({
          where: { id: missionId },
          data: { status: 'RUNNING', error: null, completedAt: null, report: null, maxRounds: Math.max(m.maxRounds, m.round + 3) },
        });
        await this.startRound({ ...m, status: 'RUNNING' });
      });
      await this.audit.log({ actorId: user.id, action: 'mission.retried', resourceType: 'mission', resourceId: missionId });
      return { ok: true };
    }
    const ctx = await this.routingContext(m, m.user, m.project, m.device);
    await this.withLock(missionId, async () => {
      const tasks = await this.prisma.task.findMany({ where: { missionId, kind: { not: 'PLAN' }, status: { in: ['FAILED', 'CANCELLED', 'BACKLOG'] } } });
      if (tasks.length === 0) throw new BadRequestException('Nenhuma etapa para retomar.');
      for (const t of tasks) {
        const r = routeStep({ kind: t.kind, pinnedAgent: t.status === 'BACKLOG' ? null : (t.selectedAgent as AgentType | null) }, ctx);
        const fallback = r.ok ? r : routeStep({ kind: t.kind }, ctx);
        if (!fallback.ok) throw new UnprocessableEntityException(`${t.title}: ${fallback.reason}`);
        await this.prisma.task.update({
          where: { id: t.id },
          data: { status: 'PLANNED', error: null, completedAt: null, attempt: 0, selectedAgent: fallback.agent, agentReason: fallback.reason, approved: false },
        });
      }
      await this.prisma.mission.update({ where: { id: missionId }, data: { status: 'RUNNING', error: null, completedAt: null, report: null } });
      await this.missionEvent(missionId, 'Missão retomada pelo usuário.');
      await this.advanceLocked(missionId);
    });
    await this.audit.log({ actorId: user.id, action: 'mission.retried', resourceType: 'mission', resourceId: missionId });
    return { ok: true };
  }

  // =====================================================================
  // Encerramento, watchdog e utilidades
  // =====================================================================

  private async finalize(missionId: string, status: 'COMPLETED' | 'FAILED' | 'CANCELLED', error?: string, orchestratorMessage?: string) {
    const mission = await this.prisma.mission.findUniqueOrThrow({ where: { id: missionId }, include: { tasks: { orderBy: { position: 'asc' } } } });
    const tasks = mission.tasks.filter((t) => t.kind !== 'PLAN');
    const report = buildFinalReport(
      {
        title: mission.title,
        prompt: mission.prompt,
        status,
        orchestratorMessage: orchestratorMessage ? redactSecrets(orchestratorMessage) : null,
        orchestrator: mission.orchestratorAgent as AgentType | null,
        rounds: mission.round,
      },
      tasks.map((t) => ({
        title: t.title,
        kind: t.kind,
        status: t.status,
        agent: t.selectedAgent as AgentType | null,
        summary: t.summary,
        error: t.error,
        changedFiles: t.changedFiles,
        branch: t.branch,
        durationMs: t.durationMs,
        costUsd: t.costUsd,
      })),
    );
    await this.prisma.mission.update({ where: { id: missionId }, data: { status, report, completedAt: new Date(), error: error ?? mission.error } });
    await this.prisma.approval.updateMany({ where: { missionId, status: 'PENDING' }, data: { status: 'EXPIRED', decidedAt: new Date() } });
    const level = status === 'COMPLETED' ? 'success' : status === 'FAILED' ? 'error' : 'info';
    const label = status === 'COMPLETED' ? 'Missão concluída' : status === 'FAILED' ? 'Missão falhou' : 'Missão cancelada';
    await this.notifications.notify(mission.userId, level, label, mission.title, `/missions/${missionId}`);
    await this.audit.log({ actorType: 'system', actorId: mission.userId, action: `mission.${status.toLowerCase()}`, resourceType: 'mission', resourceId: missionId, metadata: { tasks: tasks.length } });
    this.emitMission(mission);
  }

  private async failMission(missionId: string, error: string) {
    this.logger.warn(`Missão ${missionId} falhou: ${error}`);
    const m = await this.prisma.mission.findUnique({ where: { id: missionId } });
    if (!m || ['COMPLETED', 'FAILED', 'CANCELLED'].includes(m.status)) return;
    await this.prisma.task.updateMany({ where: { missionId, status: { in: ['PLANNED', 'AWAITING_APPROVAL'] } }, data: { status: 'CANCELLED', completedAt: new Date() } });
    await this.prisma.mission.update({ where: { id: missionId }, data: { error: redactSecrets(error).slice(0, 4000) } });
    await this.finalize(missionId, 'FAILED', redactSecrets(error).slice(0, 4000));
  }

  private async sweep() {
    const policy = await this.policy.get();
    // Watchdog: tarefas ativas além do limite de duração (+ margem).
    const deadline = new Date(Date.now() - (policy.maxTaskDurationMinutes + 5) * 60_000);
    const stuck = await this.prisma.task.findMany({ where: { status: { in: ['RUNNING', 'IN_REVIEW', 'TESTING'] }, startedAt: { lt: deadline } } });
    for (const t of stuck) {
      this.realtime.toDevice(t.deviceId, ServerToDeviceEvents.taskCancel, { taskId: t.id });
      await this.failTask(t.id, 'Tempo limite de execução excedido (watchdog do NEXUS).', false);
    }
    // Dispositivos marcados ONLINE sem conexão ativa.
    const online = await this.prisma.device.findMany({ where: { status: 'ONLINE' }, select: { id: true, userId: true } });
    for (const d of online) {
      if (!this.realtime.isDeviceOnline(d.id)) {
        await this.prisma.device.update({ where: { id: d.id }, data: { status: 'OFFLINE' } });
        this.realtime.toUser(d.userId, WebEvents.deviceStatus, { deviceId: d.id, status: 'OFFLINE' });
      }
    }
    // Limpeza: pareamentos expirados e retenção de auditoria.
    await this.prisma.devicePairing.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 86_400_000) } } });
    await this.prisma.auditLog.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - policy.auditRetentionDays * 86_400_000) } } });
  }

  private async addEvent(task: Pick<Task, 'id' | 'userId' | 'missionId'>, type: string, message: string) {
    const ev = await this.prisma.taskEvent.create({ data: { taskId: task.id, eventType: type, message } });
    this.realtime.toUser(task.userId, WebEvents.taskEvent, {
      taskId: task.id,
      missionId: task.missionId,
      events: [{ ts: ev.createdAt.toISOString(), kind: type, text: message }],
    });
  }

  private async missionEvent(missionId: string, message: string) {
    const m = await this.prisma.mission.findUnique({ where: { id: missionId }, select: { userId: true } });
    if (m) this.realtime.toUser(m.userId, WebEvents.taskEvent, { missionId, taskId: null, events: [{ ts: new Date().toISOString(), kind: 'status', text: message }] });
  }

  private emitTask(t: Pick<Task, 'id' | 'userId' | 'missionId' | 'status'>) {
    this.realtime.toUser(t.userId, WebEvents.taskUpdated, { taskId: t.id, missionId: t.missionId, status: t.status });
  }

  private emitMission(m: Pick<Mission, 'id' | 'userId'>) {
    this.realtime.toUser(m.userId, WebEvents.missionUpdated, { missionId: m.id });
  }
}

import { EventEmitter } from 'node:events';
import {
  AGENT_LABELS,
  type AckResponse,
  type AgentEvent,
  DeviceEvents,
  inScope,
  ORCHESTRATOR_JSON_SCHEMA,
  type OrgPolicy,
  PLAN_JSON_SCHEMA,
  TASK_KIND_LABELS,
  type TaskDispatch,
  TaskDispatchSchema,
  type TaskResult,
} from '@adc/contracts';
import { type AgentRun, extractJsonObject } from '@adc/agent-core';
import { assertAuthorizableRoot, buildPolicyPreamble, redactSecrets } from '@adc/security';
import type { AgentRegistry } from './agents';
import { changedSince, diffStat, ensureWorktree, excludeFromGit, gitInfo, statusSnapshot } from './git';
import { TeamBoard } from './team-board';
import type { DesktopHost } from './host';
import type { LocalLogger } from './logger';
import type { LocalProject, LocalSettings } from './store';

const READ_ONLY_KINDS = new Set(['PLAN', 'ANALYZE', 'REVIEW']);

export interface TaskView {
  taskId: string;
  missionId: string;
  title: string;
  kind: string;
  agent: string;
  /** Membro da equipe (função · IA · modelo). */
  member?: string;
  model?: string | null;
  projectName: string;
  status: 'confirming' | 'preparing' | 'running' | 'completed' | 'failed' | 'cancelled';
  startedAt: string;
  finishedAt?: string;
  workspace?: string;
  error?: string;
  events: AgentEvent[];
}

interface Running {
  view: TaskView;
  dispatch: TaskDispatch;
  run?: AgentRun;
  cancelled: boolean;
  /** Workspace no quadro da equipe (quando houver). */
  boardCwd?: string;
  pending: AgentEvent[];
  flushTimer?: NodeJS.Timeout;
}

export interface TaskRunnerDeps {
  host: DesktopHost;
  logger: LocalLogger;
  registry: AgentRegistry;
  findProject: (id: string) => LocalProject | undefined;
  settings: () => LocalSettings;
  policy: () => OrgPolicy;
  send: (event: string, payload: unknown) => void;
}

/**
 * Executor local de tarefas. Revalida TODA tarefa recebida (spec 8, passo 10):
 * projeto autorizado localmente, agente utilizável/permitido, capacidade compatível,
 * permissões coerentes com o tipo e confirmação local quando exigida.
 * O servidor nunca envia caminhos nem linhas de comando — só o ID do projeto.
 */
export class TaskRunner extends EventEmitter {
  private readonly running = new Map<string, Running>();
  private readonly finished: TaskView[] = [];
  private readonly seenKeys = new Set<string>();
  private readonly board = new TeamBoard();

  constructor(private readonly deps: TaskRunnerDeps) {
    super();
  }

  activeIds(): string[] {
    return [...this.running.keys()];
  }

  views(): { active: TaskView[]; recent: TaskView[] } {
    return { active: [...this.running.values()].map((r) => r.view), recent: this.finished.slice(0, 30) };
  }

  async handleDispatch(raw: unknown): Promise<AckResponse> {
    const parsed = TaskDispatchSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, error: 'INVALID_PAYLOAD' };
    const d = parsed.data;
    const existing = this.running.get(d.taskId);
    if (existing) return existing.dispatch.idempotencyKey === d.idempotencyKey ? { ok: true } : { ok: false, error: 'BUSY' };
    if (this.seenKeys.has(d.idempotencyKey)) return { ok: true };

    const { logger, registry } = this.deps;
    const policy = this.deps.policy();
    const reject = (error: string, detail?: string): AckResponse => {
      logger.warn(`Tarefa recusada localmente: ${error}`, { taskId: d.taskId, detail });
      return { ok: false, error };
    };

    if (this.deps.settings().paused) return { ok: false, error: 'PAUSED' };
    if (this.running.size >= policy.maxParallelTasksPerDevice) return { ok: false, error: 'BUSY' };
    const project = this.deps.findProject(d.projectId);
    if (!project) return reject('PROJECT_NOT_AUTHORIZED');
    try {
      assertAuthorizableRoot(project.path);
    } catch (err) {
      return reject('PROJECT_PATH_INVALID', String(err));
    }
    if (!policy.allowedAgents.includes(d.agent)) return reject('AGENT_NOT_ALLOWED');
    if (!registry.isUsable(d.agent)) return reject('AGENT_UNAVAILABLE');
    const caps = registry.report(d.agent)!.capabilities;
    if (READ_ONLY_KINDS.has(d.kind) && d.permission !== 'read-only') return reject('PERMISSION_MISMATCH');
    if (d.permission === 'read-only' && !caps.readOnlyMode) return reject('AGENT_CAPABILITY_MISSING');
    if (d.permission === 'workspace-write' && !caps.workspaceWrite) return reject('AGENT_CAPABILITY_MISSING');

    this.seenKeys.add(d.idempotencyKey);
    const entry: Running = {
      dispatch: d,
      cancelled: false,
      pending: [],
      view: {
        taskId: d.taskId,
        missionId: d.missionId,
        title: d.title,
        kind: d.kind,
        agent: AGENT_LABELS[d.agent],
        member: d.member?.label,
        model: d.model ?? null,
        projectName: project.name,
        status: 'preparing',
        startedAt: new Date().toISOString(),
        events: [],
      },
    };
    this.running.set(d.taskId, entry);
    logger.info('Tarefa aceita', { taskId: d.taskId, kind: d.kind, agent: d.agent, project: project.name, permission: d.permission, risk: d.risk });
    this.changed();
    void this.execute(entry, project).catch((err) => this.finish(entry, 'failed', { error: `Erro interno do Desktop Agent: ${String(err instanceof Error ? err.message : err)}`, retryable: true }));
    return { ok: true };
  }

  private async execute(entry: Running, project: LocalProject) {
    const d = entry.dispatch;
    const { host, registry } = this.deps;
    const needsConfirm = d.requireLocalConfirmation || (this.deps.settings().requireLocalConfirmForWrite && d.permission === 'workspace-write');
    if (needsConfirm) {
      entry.view.status = 'confirming';
      this.changed();
      this.deps.send(DeviceEvents.taskLocalApproval, { taskId: d.taskId, reason: d.requireLocalConfirmation ? `Operação de risco ${d.risk}` : 'Confirmação local de alterações habilitada' });
      const ok = await host.confirm({
        title: 'NEXUS solicita execução',
        message: `${d.title}\n${AGENT_LABELS[d.agent]} · ${project.name}`,
        detail: `Tipo: ${TASK_KIND_LABELS[d.kind]} · Permissão: ${d.permission === 'read-only' ? 'somente leitura' : 'alterar arquivos'} · Risco: ${d.risk}\n\nPasta: ${project.path}\n\nPermitir que esta tarefa seja executada neste computador?`,
        confirmLabel: 'Permitir execução',
      });
      if (!ok) return this.finish(entry, 'cancelled', { error: 'Execução recusada pelo usuário no computador local.' });
    }
    if (entry.cancelled) return this.finish(entry, 'cancelled', { error: 'Cancelada antes de iniciar.' });

    entry.view.status = 'preparing';
    this.changed();
    const info = await gitInfo(project.path);
    let cwd = project.path;
    let branch: string | null = info.currentBranch;
    let workspace: TaskResult['workspace'] = 'project';
    if (d.isolation.mode === 'worktree' && info.isGitRepo) {
      const wt = await ensureWorktree(project.path, d.isolation.key, this.deps.host.dataDir);
      cwd = wt.path;
      branch = wt.branch;
      workspace = 'worktree';
      this.pushEvent(entry, { ts: new Date().toISOString(), kind: 'status', text: `Workspace isolado: branch ${wt.branch}` });
    }
    entry.view.workspace = workspace === 'worktree' ? `worktree ${branch}` : project.path;
    if (info.isGitRepo) {
      // Quadro da equipe (.nexus/TEAM.md): os agentes em paralelo enxergam uns aos outros.
      await excludeFromGit(cwd, '.nexus/');
      entry.boardCwd = cwd;
      this.board.join(cwd, {
        taskId: d.taskId,
        label: d.member?.label ?? AGENT_LABELS[d.agent],
        title: d.title,
        kind: TASK_KIND_LABELS[d.kind],
        write: d.permission === 'workspace-write',
        files: d.scope,
      });
    }
    const before = info.isGitRepo ? await statusSnapshot(cwd) : new Map<string, string>();
    if (entry.cancelled) return this.finish(entry, 'cancelled', { error: 'Cancelada antes de iniciar.' });

    const note =
      workspace === 'worktree'
        ? `\n\n[Ambiente] Você está em um git worktree isolado na branch ${branch}, criado a partir do último commit. Outros agentes da equipe podem estar trabalhando neste mesmo worktree ao mesmo tempo. Não faça merge nem push.`
        : '';
    if (d.model) this.pushEvent(entry, { ts: new Date().toISOString(), kind: 'status', text: `Modelo escolhido: ${d.model}` });
    const run = await registry.get(d.agent).startSession({
      cwd,
      prompt: d.instructions + note,
      policyPreamble: buildPolicyPreamble({ permission: d.permission, taskKind: TASK_KIND_LABELS[d.kind] }),
      permission: d.permission,
      taskKind: d.kind,
      timeoutSec: d.timeoutSec,
      isGitRepo: info.isGitRepo,
      outputSchema: d.structuredOutput === 'plan' ? PLAN_JSON_SCHEMA : d.structuredOutput === 'orchestrator' ? ORCHESTRATOR_JSON_SCHEMA : null,
      model: d.model ?? null,
      onEvent: (e) => this.pushEvent(entry, e),
    });
    entry.run = run;
    entry.view.status = 'running';
    this.changed();
    if (entry.cancelled) await run.stop('Cancelada');

    const r = await run.done;
    if (entry.cancelled) return this.finish(entry, 'cancelled', { error: 'Cancelada pelo usuário.' });
    if (r.isError) return this.finish(entry, 'failed', { error: r.errorMessage ?? 'O agente terminou com erro.', retryable: false });

    const after = info.isGitRepo ? await statusSnapshot(cwd) : new Map<string, string>();
    let changedFiles = changedSince(before, after).filter((f) => !f.startsWith('.nexus/'));
    // Com colegas escrevendo em paralelo, atribui a esta tarefa apenas o que é dela.
    const peers = entry.boardCwd ? this.board.peerScopes(entry.boardCwd, d.taskId).filter((s) => s.length > 0) : [];
    if (peers.length) {
      changedFiles = changedFiles.filter((f) => (d.scope.length > 0 && inScope(f, d.scope)) || !peers.some((s) => inScope(f, s)));
    }
    changedFiles = changedFiles.slice(0, 500);
    const result: TaskResult = {
      exitCode: r.exitCode,
      durationMs: r.durationMs,
      costUsd: r.costUsd ?? null,
      summary: redactSecrets(r.finalText || '(o agente não produziu relatório final)'),
      changedFiles,
      diffStat: info.isGitRepo && changedFiles.length ? await diffStat(cwd) : null,
      branch,
      workspace,
      structured: d.structuredOutput ? (r.structured ?? extractJsonObject(r.finalText) ?? undefined) : undefined,
    };
    return this.finish(entry, 'completed', { result });
  }

  private pushEvent(entry: Running, e: AgentEvent) {
    entry.view.events.push(e);
    if (entry.view.events.length > 300) entry.view.events.splice(0, entry.view.events.length - 300);
    entry.pending.push(e);
    if (!entry.flushTimer) entry.flushTimer = setTimeout(() => this.flush(entry), 400);
    this.emit('task-event', entry.view.taskId, e);
    if (entry.boardCwd) this.board.activity(entry.boardCwd, entry.view.taskId, e);
  }

  private flush(entry: Running) {
    if (entry.flushTimer) clearTimeout(entry.flushTimer);
    entry.flushTimer = undefined;
    while (entry.pending.length) {
      const batch = entry.pending.splice(0, 200);
      this.deps.send(DeviceEvents.taskProgress, { taskId: entry.view.taskId, events: batch });
    }
  }

  private finish(entry: Running, status: 'completed' | 'failed' | 'cancelled', opts: { result?: TaskResult; error?: string; retryable?: boolean }) {
    this.flush(entry);
    const id = entry.view.taskId;
    if (status === 'completed' && opts.result) {
      this.deps.send(DeviceEvents.taskCompleted, { taskId: id, result: opts.result });
    } else {
      this.deps.send(DeviceEvents.taskFailed, { taskId: id, error: redactSecrets(opts.error ?? 'Falha'), retryable: Boolean(opts.retryable), cancelled: status === 'cancelled' });
    }
    if (entry.boardCwd) {
      const label = status === 'completed' ? 'concluída' : status === 'failed' ? 'falhou' : 'cancelada';
      this.board.leave(entry.boardCwd, id, label, opts.result?.changedFiles);
    }
    entry.view.status = status;
    entry.view.finishedAt = new Date().toISOString();
    entry.view.error = opts.error;
    this.running.delete(id);
    this.finished.unshift({ ...entry.view, events: entry.view.events.slice(-80) });
    this.finished.splice(30);
    this.deps.logger.info(`Tarefa ${status}`, { taskId: id, error: opts.error, changedFiles: opts.result?.changedFiles.length });
    if (status !== 'cancelled') {
      this.deps.host.notify(status === 'completed' ? 'Tarefa concluída' : 'Tarefa falhou', `${entry.view.title} · ${entry.view.agent}`);
    }
    this.changed();
  }

  async cancel(taskId: string, reason = 'Cancelada pelo usuário no painel') {
    const entry = this.running.get(taskId);
    if (!entry) return;
    entry.cancelled = true;
    await entry.run?.stop(reason);
  }

  async stopAll(reason: string): Promise<string[]> {
    const ids = this.activeIds();
    await Promise.all(ids.map((id) => this.cancel(id, reason)));
    return ids;
  }

  private changed() {
    this.emit('changed');
  }
}

'use client';

import { ArrowRight, Brain, Crown, Hourglass, Radio, Users } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { AGENT_LABELS, type AgentType, TASK_KIND_LABELS, TEAM_ROLES, type TeamRole } from '@adc/contracts';
import { isActiveStatus, type LiveEvent, type MissionDetail, type MissionTask } from '@/lib/mission-live';
import { AgentAvatar, TaskStatusBadge } from './status';
import { Badge, cn } from './ui';

const KIND_STYLE: Record<string, string> = {
  message: 'text-zinc-200',
  command: 'text-cyan-300',
  tool: 'text-violet-300',
  status: 'text-zinc-500',
  result: 'text-emerald-300',
  error: 'text-red-300',
  stderr: 'text-amber-300/80',
  thinking: 'text-zinc-500 italic',
  raw: 'text-zinc-500',
};
const KIND_ICON: Record<string, string> = { command: '$', tool: '⚙', message: '›', result: '✔', error: '✖', thinking: '…', status: '•', stderr: '!' };

function Stream({ events, running, height = 'h-64' }: { events: LiveEvent[]; running: boolean; height?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight;
  }, [events.length]);
  return (
    <div ref={ref} className={cn('overflow-y-auto bg-black/50 px-3 py-2 font-mono text-[11.5px] leading-relaxed', height)}>
      {events.length === 0 && <div className="text-zinc-600">{running ? 'Conectando ao agente…' : 'Sem atividade ainda.'}</div>}
      {events.map((e, i) => (
        <div key={i} className={cn('flex gap-2 py-px', KIND_STYLE[e.eventType] ?? 'text-zinc-400')}>
          <span className="w-3 shrink-0 text-zinc-600">{KIND_ICON[e.eventType] ?? '·'}</span>
          <span className="min-w-0 break-words whitespace-pre-wrap">{e.message.length > 1200 ? e.message.slice(0, 1200) + '…' : e.message}</span>
        </div>
      ))}
      {running && <span className="ml-5 inline-block h-3.5 w-1.5 animate-pulse bg-violet-400 align-middle" />}
    </div>
  );
}

function roundOf(t: MissionTask): number {
  const m = /^r(\d+)-/.exec(t.key) ?? /^__orch-(\d+)$/.exec(t.key);
  return m ? Number(m[1]) : 0;
}

/** Painel do orquestrador: raciocínio, mensagens e delegações por rodada. */
function OrchestratorPanel({ mission, events }: { mission: MissionDetail; events: LiveEvent[] }) {
  const agent = (mission.orchestratorAgent ?? 'claude-code') as AgentType;
  const orchTasks = mission.tasks.filter((t) => t.key.startsWith('__orch-')).sort((a, b) => roundOf(a) - roundOf(b));
  const thinkingNow = orchTasks.some((t) => isActiveStatus(t.status));
  const workers = mission.tasks.filter((t) => t.kind !== 'PLAN');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [orchTasks.length, events.length]);

  return (
    <div className="glass flex h-[560px] flex-col overflow-hidden rounded-2xl xl:h-[856px]">
      <div className="relative shrink-0 border-b border-line bg-gradient-to-br from-violet-600/20 via-transparent to-cyan-500/10 p-4">
        <div className="flex items-center gap-3">
          <div className={cn('relative rounded-xl', thinkingNow && 'shadow-[0_0_30px_rgba(139,123,255,0.7)]')}>
            <AgentAvatar agent={agent} size={44} />
            <Crown className="absolute -top-2 -right-2 h-4 w-4 text-amber-300 drop-shadow" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-semibold tracking-[0.18em] text-violet-300 uppercase">Orquestrador</div>
            <div className="font-semibold">
              {AGENT_LABELS[agent]}
              {mission.orchestratorModel && <span className="ml-1.5 font-mono text-[11px] font-normal text-muted">{mission.orchestratorModel}</span>}
            </div>
            <div className="text-xs text-muted">
              Rodada {mission.round || 1} de {mission.maxRounds} · comandando {missionMembers(mission).length} IA(s)
            </div>
          </div>
          {thinkingNow ? (
            <Badge tone="accent">
              <Brain className="h-3 w-3 animate-pulse" /> pensando
            </Badge>
          ) : workers.some((t) => isActiveStatus(t.status)) ? (
            <Badge tone="info">
              <Hourglass className="h-3 w-3" /> acompanhando a equipe
            </Badge>
          ) : null}
        </div>
      </div>
      <div ref={ref} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {orchTasks.length === 0 && <div className="text-sm text-muted">Iniciando o orquestrador…</div>}
        {orchTasks.map((o) => {
          const r = roundOf(o);
          const decision = o.result?.structured;
          const evs = events.filter((e) => e.taskId === o.id);
          const thinking = decision?.thinking ?? evs.filter((e) => e.eventType === 'thinking').map((e) => e.message).pop();
          const message = decision?.message ?? evs.filter((e) => e.eventType === 'message').map((e) => e.message).pop();
          const delegated = workers.filter((t) => roundOf(t) === r);
          const active = isActiveStatus(o.status);
          const reading = evs.filter((e) => e.eventType === 'tool' || e.eventType === 'command').slice(-4);
          return (
            <div key={o.id} className="relative pl-5">
              <div className="absolute top-1 bottom-0 left-1.5 w-px bg-gradient-to-b from-violet-400/60 to-transparent" />
              <div className={cn('absolute top-1 left-0 h-3 w-3 rounded-full border-2 border-violet-400', active ? 'animate-pulse bg-violet-400' : 'bg-[#0c0e15]')} />
              <div className="text-[11px] font-semibold tracking-wider text-violet-300 uppercase">Rodada {r}</div>
              {active && !thinking && (
                <div className="mt-2 space-y-1">
                  <div className="flex items-center gap-2 text-sm text-zinc-300">
                    <span className="flex gap-0.5">
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-violet-400" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-violet-400 [animation-delay:150ms]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-violet-400 [animation-delay:300ms]" />
                    </span>
                    {r === 1 ? 'Lendo o projeto e montando a estratégia…' : 'Conferindo o trabalho da equipe…'}
                  </div>
                  {reading.map((e, i) => (
                    <div key={i} className="truncate font-mono text-[11px] text-zinc-500">
                      ⚙ {e.message}
                    </div>
                  ))}
                </div>
              )}
              {thinking && (
                <div className="mt-2 rounded-xl rounded-tl-sm border border-violet-400/20 bg-violet-500/[0.07] px-3 py-2 text-sm text-zinc-200 italic">
                  <Brain className="mr-1.5 inline h-3.5 w-3.5 text-violet-300" />
                  {thinking}
                </div>
              )}
              {message && decision?.status === 'continue' && <div className="mt-2 text-sm whitespace-pre-wrap text-zinc-300">{message}</div>}
              {delegated.length > 0 && (
                <div className="mt-2 space-y-1.5">
                  {delegated.map((t) => (
                    <div key={t.id} className="flex items-center gap-2 rounded-lg border border-line bg-white/[0.02] px-2.5 py-1.5 text-xs">
                      <ArrowRight className="h-3 w-3 shrink-0 text-violet-300" />
                      <AgentAvatar agent={t.selectedAgent} size={18} />
                      {t.role && <span className="shrink-0 text-[10px] font-semibold text-violet-200">{t.role}</span>}
                      <span className="min-w-0 flex-1 truncate">{t.title}</span>
                      <TaskStatusBadge status={t.status} />
                    </div>
                  ))}
                </div>
              )}
              {decision && decision.status !== 'continue' && (
                <div className={cn('mt-2 rounded-lg px-3 py-2 text-sm', decision.status === 'done' ? 'bg-emerald-500/10 text-emerald-200' : 'bg-red-500/10 text-red-200')}>
                  {decision.status === 'done' ? '✔ Missão concluída pelo orquestrador.' : '✖ Orquestrador declarou a missão bloqueada.'}
                </div>
              )}
              {o.status === 'FAILED' && <div className="mt-2 text-xs text-red-300">{o.error}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface LaneMember {
  id: string;
  agent: string;
  model: string | null;
  role: TeamRole;
  customRole?: string;
  focus?: string;
}

/** Membros da equipe da missão (missões antigas: um membro por agente que recebeu tarefas). */
export function missionMembers(mission: Pick<MissionDetail, 'team' | 'workerAgents' | 'planner' | 'tasks'>): LaneMember[] {
  if (mission.team?.length) return mission.team.map((m) => ({ ...m, model: m.model ?? null, role: m.role ?? 'fullstack' }));
  const agents = [
    ...new Set([...(mission.planner === 'orchestrator' ? mission.workerAgents : []), ...mission.tasks.filter((t) => t.kind !== 'PLAN').map((t) => t.selectedAgent).filter((a): a is string => Boolean(a))]),
  ];
  return agents.map((a) => ({ id: a, agent: a, model: null, role: 'fullstack' as const }));
}

export const tasksOfMember = (tasks: MissionTask[], m: LaneMember) => tasks.filter((t) => (t.memberId ? t.memberId === m.id : t.selectedAgent === m.id));

export function RoleBadge({ role, customRole }: { role: TeamRole; customRole?: string }) {
  const info = TEAM_ROLES[role] ?? TEAM_ROLES.fullstack;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-violet-400/25 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-violet-200">
      <span>{info.emoji}</span>
      {role === 'custom' ? customRole || 'Personalizada' : info.label}
    </span>
  );
}

/** Raia ao vivo de um membro da equipe — todas com o mesmo tamanho. */
function AgentLane({ member, tasks, events }: { member: LaneMember; tasks: MissionTask[]; events: LiveEvent[] }) {
  const agent = member.agent;
  const current = tasks.find((t) => isActiveStatus(t.status)) ?? [...tasks].reverse().find((t) => t.status !== 'PLANNED') ?? tasks[tasks.length - 1];
  const running = Boolean(current && isActiveStatus(current.status));
  const taskIds = new Set(tasks.map((t) => t.id));
  const stream = useMemo(() => {
    const out: LiveEvent[] = [];
    let lastTask: string | null = null;
    for (const e of events) {
      if (!e.taskId || !taskIds.has(e.taskId)) continue;
      if (e.taskId !== lastTask) {
        const t = tasks.find((x) => x.id === e.taskId);
        out.push({ taskId: e.taskId, eventType: 'status', message: `━━ ${t?.title ?? 'tarefa'} ━━`, createdAt: e.createdAt });
        lastTask = e.taskId;
      }
      if (e.eventType !== 'thinking' || e.message.length < 400) out.push(e);
    }
    return out.slice(-250);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, tasks]);
  const done = tasks.filter((t) => t.status === 'COMPLETED').length;

  const waiting = tasks.some((t) => t.status === 'PLANNED' || t.status === 'AWAITING_APPROVAL');
  const scope = current && isActiveStatus(current.status) ? current.scope ?? [] : [];

  return (
    <div className={cn('glass flex h-[420px] min-w-0 flex-col overflow-hidden rounded-2xl transition', running && 'border-violet-400/40 shadow-[0_0_30px_rgba(139,123,255,0.15)]')}>
      <div className={cn('h-0.5 shrink-0', running && 'running-bar')} />
      <div className="shrink-0 border-b border-line px-4 py-3">
        <div className="flex items-center gap-3">
          <AgentAvatar agent={agent} size={36} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <RoleBadge role={member.role} customRole={member.customRole} />
              {running ? (
                <span className="flex items-center gap-1 text-[10px] font-semibold text-emerald-300">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" /> AO VIVO
                </span>
              ) : (
                <span className="text-[10px] font-medium text-zinc-500">{waiting ? 'AGUARDANDO' : tasks.length ? 'OCIOSO' : 'PRONTO'}</span>
              )}
            </div>
            <div className="mt-0.5 truncate text-sm font-semibold">
              {AGENT_LABELS[agent as AgentType] ?? agent}
              <span className="ml-1.5 font-mono text-[11px] font-normal text-muted">{member.model ?? 'modelo padrão'}</span>
            </div>
          </div>
          <div className="shrink-0 text-right text-[10px] text-muted">
            <span className="text-sm font-semibold text-fg">
              {done}/{tasks.length}
            </span>
            <div>tarefas</div>
          </div>
        </div>
        <div className="mt-2 truncate text-xs text-zinc-300">{current ? `${TASK_KIND_LABELS[current.kind]} · ${current.title}` : 'Aguardando o orquestrador delegar trabalho…'}</div>
        <div className="mt-1 flex h-4 items-center gap-1 overflow-hidden">
          {scope.slice(0, 4).map((s) => (
            <span key={s} className="shrink-0 truncate rounded bg-white/5 px-1.5 font-mono text-[10px] text-cyan-300/80">
              📁 {s}
            </span>
          ))}
        </div>
      </div>
      <Stream events={stream} running={running} height="min-h-0 flex-1" />
    </div>
  );
}

/** Sala de comando: orquestrador + todas as IAs trabalhando ao vivo. */
export function CommandCenter({ mission, events, compact }: { mission: MissionDetail; events: LiveEvent[]; compact?: boolean }) {
  const workers = mission.tasks.filter((t) => t.kind !== 'PLAN').sort((a, b) => a.position - b.position);
  const members = missionMembers(mission);
  const planTask = mission.tasks.find((t) => t.kind === 'PLAN' && !t.key.startsWith('__orch-'));
  const liveNow = members.filter((m) => tasksOfMember(workers, m).some((t) => isActiveStatus(t.status)));

  return (
    <div className={cn('grid items-start gap-4', mission.planner === 'orchestrator' && !compact && 'xl:grid-cols-[380px_1fr]')}>
      {mission.planner === 'orchestrator' && <OrchestratorPanel mission={mission} events={events} />}
      <div className="min-w-0 space-y-4">
        {liveNow.length > 1 && (
          <div className="flex items-center gap-3 rounded-xl border border-emerald-400/20 bg-emerald-500/[0.06] px-4 py-2 text-xs text-emerald-200">
            <Users className="h-4 w-4" />
            <span>
              <b>{liveNow.length} IAs trabalhando em paralelo</b> — cada uma vê o que as outras estão fazendo pelo quadro da equipe (.nexus/TEAM.md).
            </span>
            <span className="ml-auto flex -space-x-1.5">
              {liveNow.map((m) => (
                <AgentAvatar key={m.id} agent={m.agent} size={20} />
              ))}
            </span>
          </div>
        )}
        {planTask && isActiveStatus(planTask.status) && (
          <div className="glass flex items-center gap-3 rounded-2xl p-4 text-sm">
            <AgentAvatar agent={planTask.selectedAgent} size={30} />
            <Radio className="h-4 w-4 animate-pulse text-violet-300" /> {AGENT_LABELS[planTask.selectedAgent as AgentType]} está montando o plano…
          </div>
        )}
        {members.length === 0 ? (
          <div className="glass flex h-40 items-center justify-center rounded-2xl text-sm text-muted">A equipe entra em ação assim que o orquestrador delegar as primeiras tarefas.</div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
            {members.map((m) => (
              <AgentLane key={m.id} member={m} tasks={tasksOfMember(workers, m)} events={events} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

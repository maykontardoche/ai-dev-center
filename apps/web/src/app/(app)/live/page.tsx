'use client';

import { ArrowRight, Brain, Crown, FolderGit2, Radio, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { AGENT_LABELS, type AgentType } from '@adc/contracts';
import { missionMembers, tasksOfMember } from '@/components/command-center';
import { AgentAvatar, MissionStatusBadge } from '@/components/status';
import { Button, cn, Empty, Loading, PageHeader } from '@/components/ui';
import { duration } from '@/lib/format';
import { type LiveMissionSummary, type LiveProject, useLiveProjects } from '@/lib/live';
import { isActiveStatus, type MissionDetail, type MissionTask } from '@/lib/mission-live';

const KIND_ICON: Record<string, string> = { command: '$', tool: '⚙', message: '›', result: '✔', thinking: '…' };

function asDetail(m: LiveMissionSummary): Pick<MissionDetail, 'team' | 'workerAgents' | 'planner' | 'tasks'> {
  return { team: m.team, workerAgents: m.workerAgents, planner: m.planner, tasks: m.tasks as unknown as MissionTask[] };
}

/** Card de projeto: mesmo tamanho para todos, com a equipe e o que está acontecendo agora. */
function ProjectCard({ project, ticker }: { project: LiveProject; ticker: ReturnType<typeof useLiveProjects>['ticker'] }) {
  const m = project.missions[0];
  const members = missionMembers(asDetail(m));
  const workers = m.tasks.filter((t) => t.kind !== 'PLAN') as unknown as MissionTask[];
  const done = workers.filter((t) => t.status === 'COMPLETED').length;
  const orchThinking = m.tasks.some((t) => t.key.startsWith('__orch-') && isActiveStatus(t.status));
  const live = ticker[m.id] ?? (m.lastEvent ? { kind: m.lastEvent.eventType, text: m.lastEvent.message, at: m.lastEvent.createdAt, taskId: m.lastEvent.taskId } : null);
  const liveTask = live?.taskId ? m.tasks.find((t) => t.id === live.taskId) : null;
  const activeCount = members.filter((mem) => tasksOfMember(workers, mem).some((t) => isActiveStatus(t.status))).length;
  const elapsed = m.startedAt ? Date.now() - new Date(m.startedAt).getTime() : 0;

  return (
    <Link href={`/live/${project.id}`} className="group block">
      <div className="glass flex h-[300px] flex-col overflow-hidden rounded-2xl transition group-hover:border-violet-400/40 group-hover:shadow-[0_0_40px_rgba(139,123,255,0.15)]">
        <div className="running-bar h-0.5 shrink-0" />
        <div className="flex shrink-0 items-start gap-3 p-4 pb-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-white/5">
            <FolderGit2 className="h-5 w-5 text-violet-300" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate font-semibold">{project.name}</span>
              <span className="flex shrink-0 items-center gap-1 rounded-full bg-red-500/15 px-1.5 text-[10px] font-semibold text-red-300">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-400" /> AO VIVO
              </span>
            </div>
            <div className="truncate text-xs text-muted">{m.title}</div>
          </div>
          <MissionStatusBadge status={m.status} />
        </div>

        <div className="flex shrink-0 items-center gap-2 px-4">
          {m.orchestratorAgent && (
            <span className={cn('relative', orchThinking && 'drop-shadow-[0_0_10px_rgba(139,123,255,0.9)]')} title={`Orquestrador: ${AGENT_LABELS[m.orchestratorAgent as AgentType]}`}>
              <AgentAvatar agent={m.orchestratorAgent} size={30} />
              <Crown className="absolute -top-1.5 -right-1.5 h-3 w-3 text-amber-300" />
            </span>
          )}
          <ArrowRight className="h-3 w-3 text-muted" />
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
            {members.slice(0, 7).map((mem) => {
              const busy = tasksOfMember(workers, mem).some((t) => isActiveStatus(t.status));
              return (
                <span key={mem.id} className={cn('relative rounded-lg', busy && 'ring-2 ring-emerald-400/70')} title={`${mem.role} · ${AGENT_LABELS[mem.agent as AgentType]}${mem.model ? ` (${mem.model})` : ''}`}>
                  <AgentAvatar agent={mem.agent} size={26} />
                  {busy && <span className="absolute -right-0.5 -bottom-0.5 h-2 w-2 animate-pulse rounded-full bg-emerald-400" />}
                </span>
              );
            })}
            {members.length > 7 && <span className="text-xs text-muted">+{members.length - 7}</span>}
          </div>
        </div>

        <div className="mx-4 mt-3 min-h-0 flex-1 overflow-hidden rounded-lg bg-black/40 px-3 py-2 font-mono text-[11px] leading-relaxed">
          {orchThinking && (
            <div className="flex items-center gap-1.5 text-violet-300">
              <Brain className="h-3 w-3 animate-pulse" /> Orquestrador pensando{m.round ? ` · rodada ${m.round}` : ''}…
            </div>
          )}
          {live ? (
            <div className="text-zinc-300">
              {liveTask?.role && <div className="text-[10px] text-violet-300">{liveTask.role}</div>}
              <span className="text-zinc-500">{KIND_ICON[live.kind] ?? '·'} </span>
              <span className="line-clamp-3 break-words">{live.text}</span>
            </div>
          ) : (
            <div className="text-zinc-600">Aguardando atividade…</div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-3 p-4 pt-3 text-[11px] text-muted">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/5">
            <div className="h-full rounded-full bg-gradient-to-r from-violet-500 to-cyan-400 transition-all" style={{ width: `${workers.length ? (done / workers.length) * 100 : 3}%` }} />
          </div>
          <span>
            {done}/{workers.length} tarefas
          </span>
          {activeCount > 0 && <span className="text-emerald-300">{activeCount} IA(s) agora</span>}
          {m.planner === 'orchestrator' && (
            <span>
              rodada {m.round}/{m.maxRounds}
            </span>
          )}
          {elapsed > 0 && <span>{duration(elapsed)}</span>}
          {project.missions.length > 1 && <span className="text-amber-300">+{project.missions.length - 1} missão</span>}
        </div>
      </div>
    </Link>
  );
}

export default function LivePage() {
  const { projects, missions, ticker } = useLiveProjects();
  const totalAgents = (missions ?? []).reduce(
    (acc, m) => acc + missionMembers(asDetail(m)).filter((mem) => tasksOfMember(m.tasks as unknown as MissionTask[], mem).some((t) => isActiveStatus(t.status))).length,
    0,
  );
  return (
    <>
      <PageHeader
        eyebrow="Ao vivo"
        title={
          <span className="flex items-center gap-3">
            <Radio className="h-6 w-6 text-red-400" /> Sala de comando
          </span>
        }
        description="Todos os projetos sendo trabalhados agora, em paralelo. Entre em um projeto para ver o orquestrador e cada IA da equipe ao vivo."
        actions={
          <Link href="/nexus">
            <Button variant="primary" icon={<Sparkles className="h-4 w-4" />}>
              Nova missão
            </Button>
          </Link>
        }
      />
      {!missions ? (
        <Loading />
      ) : projects.length === 0 ? (
        <Empty icon={<Radio className="h-7 w-7" />} title="Nenhuma IA trabalhando agora" action={<Link href="/nexus"><Button variant="primary">Lançar uma missão</Button></Link>}>
          Lance missões em vários projetos: cada um aparece aqui como um card ao vivo.
        </Empty>
      ) : (
        <>
          <div className="mb-5 flex flex-wrap gap-3 text-xs">
            <span className="rounded-full border border-line bg-white/[0.03] px-3 py-1">
              <b className="text-fg">{projects.length}</b> projeto(s) em andamento
            </span>
            <span className="rounded-full border border-line bg-white/[0.03] px-3 py-1">
              <b className="text-fg">{missions.length}</b> missão(ões) ativa(s)
            </span>
            <span className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-3 py-1 text-emerald-200">
              <b>{totalAgents}</b> IA(s) executando agora
            </span>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {projects.map((p) => (
              <ProjectCard key={p.id} project={p} ticker={ticker} />
            ))}
          </div>
        </>
      )}
    </>
  );
}


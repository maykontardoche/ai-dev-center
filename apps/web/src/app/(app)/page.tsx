'use client';

import { ArrowRight, Bot, CheckCircle2, ClipboardCheck, Clock, FolderGit2, Gauge, Monitor, Sparkles, SquareTerminal, Zap } from 'lucide-react';
import Link from 'next/link';
import useSWR from 'swr';
import type { AgentState, MissionStatus, TaskStatus } from '@adc/contracts';
import { ReadinessPanel } from '@/components/readiness';
import { AgentAvatar, AgentStateBadge, MissionStatusBadge, TaskStatusBadge } from '@/components/status';
import { Badge, Button, Card, Dot, Empty, Loading, PageHeader, Stat } from '@/components/ui';
import { fetcher } from '@/lib/api';
import { pct, timeAgo } from '@/lib/format';
import { useMe } from '@/lib/hooks';

interface Dashboard {
  devices: Array<{ id: string; name: string; online: boolean; lastSeenAt: string | null; paused: boolean; agents: Array<{ agentType: string; label: string; state: AgentState; version: string | null }> }>;
  projects: Array<{ id: string; name: string; currentBranch: string | null; isGitRepo: boolean; updatedAt: string }>;
  activeTasks: Array<{ id: string; title: string; status: TaskStatus; selectedAgent: string | null; mission: { id: string; title: string } }>;
  recentMissions: Array<{ id: string; title: string; status: MissionStatus; createdAt: string; project: { name: string }; tasks: Array<{ status: TaskStatus; kind: string }> }>;
  pendingApprovals: number;
  sessions: Array<{ id: string; shell: string; project: { name: string } }>;
  week: { tasks: number; completed: number; successRate: number | null; agentMinutes: number };
}

export default function DashboardPage() {
  const { data: me } = useMe();
  const { data } = useSWR<Dashboard>('/dashboard', fetcher, { refreshInterval: 30_000 });
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';

  return (
    <>
      <PageHeader
        eyebrow="Dashboard"
        title={`${greet}, ${me?.name.split(' ')[0] ?? ''}`}
        description="Seus agentes, missões e computadores em um só lugar."
        actions={
          <Link href="/nexus">
            <Button variant="primary" icon={<Sparkles className="h-4 w-4" />}>
              Nova missão
            </Button>
          </Link>
        }
      />
      <ReadinessPanel />
      {!data ? (
        <Loading />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Tarefas em andamento" value={data.activeTasks.length} icon={<Zap className="h-4 w-4" />} tone="accent" hint={`${data.sessions.length} sessão(ões) de terminal`} />
            <Stat label="Aprovações pendentes" value={data.pendingApprovals} icon={<ClipboardCheck className="h-4 w-4" />} tone="warn" hint={data.pendingApprovals ? 'Aguardando sua decisão' : 'Nada pendente'} />
            <Stat label="Taxa de sucesso (7d)" value={pct(data.week.successRate)} icon={<Gauge className="h-4 w-4" />} tone="ok" hint={`${data.week.completed}/${data.week.tasks} tarefas concluídas`} />
            <Stat label="Tempo de agentes (7d)" value={`${data.week.agentMinutes} min`} icon={<Clock className="h-4 w-4" />} tone="info" hint="executados no seu computador" />
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <Card
              className="lg:col-span-2"
              title="Missões recentes"
              action={
                <Link href="/nexus" className="flex items-center gap-1 text-xs text-accent hover:underline">
                  Ver todas <ArrowRight className="h-3 w-3" />
                </Link>
              }
            >
              {data.recentMissions.length === 0 ? (
                <Empty icon={<Sparkles className="h-6 w-6" />} title="Nenhuma missão ainda" action={<Link href="/nexus"><Button variant="primary" size="sm">Criar primeira missão</Button></Link>}>
                  Descreva o que precisa e o NEXUS planeja e distribui entre seus agentes.
                </Empty>
              ) : (
                <div className="-my-2 divide-y divide-line">
                  {data.recentMissions.map((m) => {
                    const steps = m.tasks.filter((t) => t.kind !== 'PLAN');
                    const done = steps.filter((t) => t.status === 'COMPLETED').length;
                    return (
                      <Link key={m.id} href={`/missions/${m.id}`} className="flex items-center gap-4 py-3 hover:opacity-90">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium">{m.title}</div>
                          <div className="mt-0.5 text-xs text-muted">
                            {m.project.name} · {timeAgo(m.createdAt)}
                          </div>
                        </div>
                        <div className="hidden w-28 sm:block">
                          <div className="h-1.5 overflow-hidden rounded-full bg-white/5">
                            <div className="h-full rounded-full bg-gradient-to-r from-violet-500 to-cyan-400" style={{ width: `${steps.length ? (done / steps.length) * 100 : 0}%` }} />
                          </div>
                          <div className="mt-1 text-right text-[10px] text-muted">
                            {done}/{steps.length} etapas
                          </div>
                        </div>
                        <MissionStatusBadge status={m.status} />
                      </Link>
                    );
                  })}
                </div>
              )}
            </Card>

            <Card title="Seus computadores" action={<Link href="/devices" className="text-xs text-accent hover:underline">Gerenciar</Link>}>
              {data.devices.length === 0 ? (
                <Empty icon={<Monitor className="h-6 w-6" />} title="Nenhum computador pareado" />
              ) : (
                <div className="space-y-4">
                  {data.devices.map((d) => (
                    <div key={d.id}>
                      <div className="flex items-center gap-2 text-sm font-medium">
                        <Dot tone={d.online ? (d.paused ? 'warn' : 'ok') : 'neutral'} pulse={d.online && !d.paused} />
                        {d.name}
                        <span className="ml-auto text-xs font-normal text-muted">{d.online ? (d.paused ? 'pausado' : 'online') : timeAgo(d.lastSeenAt)}</span>
                      </div>
                      <div className="mt-2 space-y-1.5 pl-4">
                        {d.agents.map((a) => (
                          <div key={a.agentType} className="flex items-center gap-2 text-xs">
                            <AgentAvatar agent={a.agentType} size={18} />
                            <span className="flex-1 text-muted">
                              {a.label} {a.version && <span className="text-zinc-600">v{a.version}</span>}
                            </span>
                            <AgentStateBadge state={a.state} />
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <Card title="Em execução agora" className="lg:col-span-2">
              {data.activeTasks.length === 0 ? (
                <div className="flex items-center gap-2 text-sm text-muted">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" /> Nenhuma tarefa ativa.
                </div>
              ) : (
                <div className="space-y-2">
                  {data.activeTasks.map((t) => (
                    <Link key={t.id} href={`/missions/${t.mission.id}`} className="flex items-center gap-3 rounded-lg border border-line bg-white/[0.02] p-3 hover:bg-white/[0.04]">
                      <AgentAvatar agent={t.selectedAgent} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm">{t.title}</div>
                        <div className="truncate text-xs text-muted">{t.mission.title}</div>
                      </div>
                      <TaskStatusBadge status={t.status} />
                    </Link>
                  ))}
                </div>
              )}
            </Card>
            <Card title="Projetos recentes" action={<Link href="/projects" className="text-xs text-accent hover:underline">Todos</Link>}>
              {data.projects.length === 0 ? (
                <Empty icon={<FolderGit2 className="h-6 w-6" />} title="Nenhum projeto">
                  Autorize uma pasta pelo Desktop Agent.
                </Empty>
              ) : (
                <div className="space-y-2">
                  {data.projects.map((p) => (
                    <Link key={p.id} href={`/projects?focus=${p.id}`} className="flex items-center gap-2 text-sm hover:text-accent">
                      <FolderGit2 className="h-4 w-4 text-muted" />
                      <span className="flex-1 truncate">{p.name}</span>
                      {p.currentBranch && <Badge>{p.currentBranch}</Badge>}
                    </Link>
                  ))}
                </div>
              )}
              {data.sessions.length > 0 && (
                <Link href="/terminal" className="mt-4 flex items-center gap-2 rounded-lg border border-line p-2.5 text-xs text-muted hover:text-fg">
                  <SquareTerminal className="h-4 w-4" /> {data.sessions.length} terminal(is) aberto(s)
                </Link>
              )}
              {data.devices.some((d) => d.agents.length === 0) && (
                <div className="mt-4 flex items-center gap-2 text-xs text-muted">
                  <Bot className="h-4 w-4" /> Detectando agentes…
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}

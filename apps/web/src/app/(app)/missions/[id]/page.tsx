'use client';

import { AlertTriangle, Ban, Check, ChevronDown, ChevronRight, FileCode2, GitBranch, Pencil, RotateCcw, ShieldAlert, Sparkles, Terminal, Trash2, X } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { AGENT_LABELS, type AgentType, EXECUTION_MODE_LABELS, type ExecutionMode, type MissionStatus, TASK_KIND_LABELS, type TaskKind, type TaskStatus } from '@adc/contracts';
import { CommandCenter } from '@/components/command-center';
import { AgentAvatar, AgentName, MissionStatusBadge, TaskStatusBadge } from '@/components/status';
import { Badge, Button, Card, cn, ErrorBox, Input, Loading, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { dateTime, duration, timeAgo } from '@/lib/format';
import { useReadiness } from '@/lib/hooks';
import { playSound } from '@/lib/sounds';
import { type MissionDetail, useMissionLive } from '@/lib/mission-live';

interface Task {
  id: string;
  key: string;
  title: string;
  description: string;
  kind: TaskKind;
  status: TaskStatus;
  selectedAgent: string | null;
  agentReason: string | null;
  risk: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  needsApproval: boolean;
  approved: boolean;
  dependsOn: string[];
  position: number;
  permission: string;
  attempt: number;
  maxAttempts: number;
  summary: string | null;
  error: string | null;
  changedFiles: string[];
  branch: string | null;
  costUsd: number | null;
  durationMs: number | null;
  startedAt: string | null;
  completedAt: string | null;
}

interface Mission {
  id: string;
  title: string;
  prompt: string;
  status: MissionStatus;
  mode: ExecutionMode;
  planner: string;
  orchestratorAgent: string | null;
  orchestratorModel: string | null;
  workerAgents: string[];
  round: number;
  maxRounds: number;
  planSource: string | null;
  planSummary: string | null;
  isolate: boolean;
  report: string | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  project: { id: string; name: string; isGitRepo: boolean; currentBranch: string | null };
  device: { id: string; name: string };
  tasks: Task[];
  approvals: Array<{ id: string; status: string; action: string; title: string; reason: string; risk: string; taskId: string | null; createdAt: string }>;
}

interface EventRow {
  id?: string;
  taskId: string | null;
  eventType: string;
  message: string;
  createdAt: string;
}

const RISK_TONE = { LOW: 'neutral', MEDIUM: 'info', HIGH: 'warn', CRITICAL: 'bad' } as const;
const EVENT_STYLE: Record<string, string> = {
  message: 'text-zinc-200',
  command: 'text-cyan-300',
  tool: 'text-violet-300',
  status: 'text-zinc-500',
  result: 'text-emerald-300',
  error: 'text-red-300',
  stderr: 'text-amber-300/80',
  thinking: 'text-zinc-600 italic',
  raw: 'text-zinc-500',
};

function depthOf(tasks: Task[]): Map<string, number> {
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  const memo = new Map<string, number>();
  const visit = (k: string, seen = new Set<string>()): number => {
    if (memo.has(k)) return memo.get(k)!;
    if (seen.has(k)) return 0;
    seen.add(k);
    const t = byKey.get(k);
    const d = t && t.dependsOn.length ? Math.max(...t.dependsOn.map((x) => visit(x, seen))) + 1 : 0;
    memo.set(k, d);
    return d;
  };
  for (const t of tasks) visit(t.key);
  return memo;
}

function PlanEditor({ mission, onDone }: { mission: Mission; onDone: () => void }) {
  const { data: readiness } = useReadiness();
  const steps = mission.tasks.filter((t) => t.kind !== 'PLAN');
  const [edits, setEdits] = useState<Record<string, { title: string; description: string; agent: string; remove: boolean }>>(
    Object.fromEntries(steps.map((t) => [t.id, { title: t.title, description: t.description, agent: t.selectedAgent ?? '', remove: false }])),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api(`/missions/${mission.id}/plan`, {
        method: 'PATCH',
        body: {
          steps: steps.map((t) => {
            const e = edits[t.id];
            return { taskId: t.id, remove: e.remove || undefined, title: e.title !== t.title ? e.title : undefined, description: e.description !== t.description ? e.description : undefined, agent: e.agent && e.agent !== t.selectedAgent ? e.agent : undefined };
          }),
        },
      });
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="space-y-3">
      {steps.map((t) => {
        const e = edits[t.id];
        return (
          <div key={t.id} className={cn('rounded-xl border border-line p-3', e.remove && 'opacity-40')}>
            <div className="flex items-center gap-2">
              <Badge tone="accent">{TASK_KIND_LABELS[t.kind]}</Badge>
              <Input value={e.title} onChange={(ev) => setEdits({ ...edits, [t.id]: { ...e, title: ev.target.value } })} className="flex-1" />
              <Select value={e.agent} onChange={(ev) => setEdits({ ...edits, [t.id]: { ...e, agent: ev.target.value } })} className="w-44">
                {(readiness?.usableAgents ?? []).map((a) => (
                  <option key={a} value={a}>
                    {AGENT_LABELS[a]}
                  </option>
                ))}
              </Select>
              <Button size="sm" variant={e.remove ? 'secondary' : 'ghost'} onClick={() => setEdits({ ...edits, [t.id]: { ...e, remove: !e.remove } })} icon={<Trash2 className="h-3.5 w-3.5" />} />
            </div>
            <Textarea rows={3} value={e.description} onChange={(ev) => setEdits({ ...edits, [t.id]: { ...e, description: ev.target.value } })} className="mt-2 text-xs" />
          </div>
        );
      })}
      <ErrorBox error={error} />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          Cancelar
        </Button>
        <Button variant="primary" loading={saving} onClick={save}>
          Salvar plano
        </Button>
      </div>
    </div>
  );
}

export default function MissionPage() {
  const { id } = useParams<{ id: string }>();
  const { mission: m, events: allEvents, mutate } = useMissionLive(id) as { mission: Mission | undefined; events: EventRow[]; mutate: () => Promise<unknown> };
  const [selected, setSelected] = useState<string | 'all'>('all');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [editing, setEditing] = useState(false);
  const [showReport, setShowReport] = useState(true);
  const logRef = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);

  const events = useMemo(() => allEvents.filter((e) => (selected === 'all' ? true : e.taskId === selected)), [allEvents, selected]);

  useEffect(() => {
    if (follow && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [events.length, follow]);

  if (!m) return <Loading />;

  const steps = m.tasks.filter((t) => t.kind !== 'PLAN').sort((a, b) => a.position - b.position);
  const planTask = m.tasks.find((t) => t.kind === 'PLAN');
  const isOrch = m.planner === 'orchestrator';
  // No modo orquestrador, as colunas são as rodadas; nos demais, a profundidade no DAG.
  const depths = isOrch ? new Map(steps.map((t) => [t.key, Math.max(0, Number(/^r(\d+)-/.exec(t.key)?.[1] ?? 1) - 1)])) : depthOf(steps);
  const columns = Math.max(0, ...depths.values()) + 1;
  const pending = m.approvals.filter((a) => a.status === 'PENDING');
  const active = !['COMPLETED', 'FAILED', 'CANCELLED'].includes(m.status);
  const done = steps.filter((t) => t.status === 'COMPLETED').length;
  const files = [...new Set(steps.flatMap((t) => t.changedFiles))];
  const branch = steps.find((t) => t.branch)?.branch;
  const cost = steps.reduce((a, t) => a + (t.costUsd ?? 0), 0);

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await mutate();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="glass relative overflow-hidden rounded-2xl p-6">
        {active && <div className="running-bar absolute inset-x-0 top-0 h-0.5" />}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-xs text-muted">
              <Sparkles className="h-3.5 w-3.5 text-violet-300" /> Missão NEXUS · {m.project.name} · {m.device.name}
            </div>
            <h1 className="mt-1.5 text-xl font-semibold tracking-tight">{m.title}</h1>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <MissionStatusBadge status={m.status} />
              <Badge>{EXECUTION_MODE_LABELS[m.mode]}</Badge>
              {isOrch ? (
                <Badge tone="accent">
                  orquestrado por {AGENT_LABELS[m.orchestratorAgent as AgentType]}
                  {m.orchestratorModel ? ` (${m.orchestratorModel})` : ''} · rodada {m.round}/{m.maxRounds}
                </Badge>
              ) : (
                m.planSource && <Badge tone="accent">plano: {m.planSource.replace('local-agent:', 'IA · ').replace('heuristic-fallback', 'heurístico (fallback)').replace('heuristic', 'heurístico')}</Badge>
              )}
              {branch && (
                <Badge tone="info">
                  <GitBranch className="h-3 w-3" /> {branch}
                </Badge>
              )}
              <span className="text-xs text-muted">criada {timeAgo(m.createdAt)}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {(m.status === 'FAILED' || m.status === 'CANCELLED') && (
              <Button icon={<RotateCcw className="h-4 w-4" />} loading={busy === 'retry'} onClick={() => act('retry', () => api(`/missions/${id}/retry`, { method: 'POST' }))}>
                Retomar
              </Button>
            )}
            {active && (
              <Button variant="danger" icon={<Ban className="h-4 w-4" />} loading={busy === 'cancel'} onClick={() => act('cancel', () => api(`/missions/${id}/cancel`, { method: 'POST' }))}>
                Cancelar missão
              </Button>
            )}
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-4 border-t border-line pt-4 text-xs sm:grid-cols-4">
          <div>
            <div className="text-muted">Progresso</div>
            <div className="mt-1 flex items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/5">
                <div className="h-full rounded-full bg-gradient-to-r from-violet-500 to-cyan-400 transition-all" style={{ width: `${steps.length ? (done / steps.length) * 100 : 0}%` }} />
              </div>
              <span className="font-medium">
                {done}/{steps.length}
              </span>
            </div>
          </div>
          <div>
            <div className="text-muted">Arquivos alterados</div>
            <div className="mt-1 font-medium">{files.length}</div>
          </div>
          <div>
            <div className="text-muted">Tempo de agentes</div>
            <div className="mt-1 font-medium">{duration(steps.reduce((a, t) => a + (t.durationMs ?? 0), 0))}</div>
          </div>
          <div>
            <div className="text-muted" title="Valor informado pelas próprias ferramentas: quanto esse uso custaria se fosse pago por token na API. Com assinatura (Claude Pro/Max, ChatGPT, Copilot), o uso conta no limite do seu plano e não é cobrado à parte.">
              Equivalente em API <span className="cursor-help text-[10px]">ⓘ</span>
            </div>
            <div className="mt-1 font-medium">{cost > 0 ? `≈ US$ ${cost.toFixed(2)}` : '—'}</div>
            {cost > 0 && <div className="text-[10px] text-muted">não é cobrança se você usa assinatura</div>}
          </div>
        </div>
      </div>

      <ErrorBox error={error} />
      {m.error && (
        <div className="flex gap-3 rounded-xl border border-red-500/30 bg-red-500/[0.07] p-4 text-sm text-red-200">
          <AlertTriangle className="h-5 w-5 shrink-0 text-red-400" />
          <div className="whitespace-pre-wrap">{m.error}</div>
        </div>
      )}

      {/* Aprovações pendentes */}
      {pending.map((a) => (
        <div key={a.id} className="flex flex-wrap items-center gap-4 rounded-2xl border border-amber-400/30 bg-gradient-to-r from-amber-500/10 to-transparent p-5">
          <ShieldAlert className="h-8 w-8 shrink-0 text-amber-300" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-sm font-semibold">
              {a.title} <Badge tone={RISK_TONE[a.risk as keyof typeof RISK_TONE]}>risco {a.risk}</Badge>
            </div>
            <div className="mt-1 line-clamp-3 text-xs text-muted">{a.reason}</div>
          </div>
          <div className="flex gap-2">
            {a.action === 'PLAN' && (
              <Button icon={<Pencil className="h-4 w-4" />} onClick={() => setEditing(true)}>
                Editar plano
              </Button>
            )}
            <Button variant="danger" icon={<X className="h-4 w-4" />} loading={busy === `rej-${a.id}`} onClick={() => act(`rej-${a.id}`, async () => { await api(`/approvals/${a.id}/reject`, { method: 'POST', body: {} }); playSound('reject'); })}>
              Rejeitar
            </Button>
            <Button variant="success" icon={<Check className="h-4 w-4" />} loading={busy === `ok-${a.id}`} onClick={() => act(`ok-${a.id}`, async () => { await api(`/approvals/${a.id}/approve`, { method: 'POST', body: {} }); playSound('approve'); })}>
              Aprovar
            </Button>
          </div>
        </div>
      ))}

      {/* Sala de comando: todas as IAs ao vivo */}
      <div>
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
          <span className={cn('h-2 w-2 rounded-full', active ? 'animate-pulse bg-red-500' : 'bg-zinc-600')} />
          Sala de comando {active ? '· ao vivo' : ''}
        </div>
        <CommandCenter mission={m as unknown as MissionDetail} events={allEvents} />
      </div>

      {/* Plano */}
      <Card title={isOrch ? 'Tarefas por rodada' : 'Plano de execução'} subtitle={isOrch ? 'Cada coluna é uma rodada de delegação do orquestrador' : m.planSummary ?? (m.status === 'PLANNING' ? 'O NEXUS está planejando…' : undefined)}>
        {editing ? (
          <PlanEditor
            mission={m}
            onDone={() => {
              setEditing(false);
              void mutate();
            }}
          />
        ) : m.status === 'PLANNING' && steps.length === 0 ? (
          <div className="flex items-center gap-4 py-6">
            <div className="nexus-orb h-10 w-10 animate-pulse rounded-full" />
            <div>
              <div className="text-sm font-medium">Planejando a missão…</div>
              <div className="text-xs text-muted">{planTask ? `${AGENT_LABELS[planTask.selectedAgent as AgentType] ?? planTask.selectedAgent} está lendo o projeto no seu computador (somente leitura).` : 'Gerando plano.'}</div>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <div className="grid min-w-[640px] gap-4" style={{ gridTemplateColumns: `repeat(${columns}, minmax(220px, 1fr))` }}>
              {Array.from({ length: columns }).map((_, col) => (
                <div key={col} className="flex flex-col gap-3">
                  <div className="text-[10px] font-medium tracking-wider text-muted uppercase">{isOrch ? 'Rodada' : 'Fase'} {col + 1}</div>
                  {steps
                    .filter((t) => depths.get(t.key) === col)
                    .map((t) => {
                      const running = ['RUNNING', 'IN_REVIEW', 'TESTING', 'QUEUED'].includes(t.status);
                      return (
                        <button
                          key={t.id}
                          onClick={() => setSelected(selected === t.id ? 'all' : t.id)}
                          className={cn(
                            'relative overflow-hidden rounded-xl border p-3.5 text-left transition',
                            selected === t.id ? 'border-violet-400/60 bg-violet-500/10' : 'border-line bg-white/[0.02] hover:bg-white/[0.04]',
                            t.status === 'COMPLETED' && 'border-emerald-400/25',
                            t.status === 'FAILED' && 'border-red-400/30',
                          )}
                        >
                          {running && <div className="running-bar absolute inset-x-0 top-0 h-0.5" />}
                          <div className="flex items-center justify-between gap-2">
                            <Badge tone="accent">{TASK_KIND_LABELS[t.kind]}</Badge>
                            <TaskStatusBadge status={t.status} />
                          </div>
                          <div className="mt-2 text-sm font-medium leading-snug">{t.title}</div>
                          <div className="mt-2.5 flex items-center justify-between text-xs text-muted">
                            <AgentName agent={t.selectedAgent} />
                            <span>{t.durationMs ? duration(t.durationMs) : t.permission === 'read-only' ? 'leitura' : 'escrita'}</span>
                          </div>
                          {(t.risk !== 'LOW' || t.needsApproval) && (
                            <div className="mt-2 flex gap-1">
                              {t.risk !== 'LOW' && <Badge tone={RISK_TONE[t.risk]}>risco {t.risk}</Badge>}
                              {t.needsApproval && <Badge tone={t.approved ? 'ok' : 'warn'}>{t.approved ? 'aprovada' : 'requer aprovação'}</Badge>}
                            </div>
                          )}
                          {t.error && <div className="mt-2 line-clamp-2 text-[11px] text-red-300">{t.error}</div>}
                        </button>
                      );
                    })}
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        {/* Log ao vivo */}
        <Card
          title={
            <span className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-muted" /> Atividade dos agentes
              {active && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />}
            </span>
          }
          subtitle={selected === 'all' ? 'Todas as etapas' : steps.find((t) => t.id === selected)?.title}
          action={
            <div className="flex items-center gap-2">
              <Select value={selected} onChange={(e) => setSelected(e.target.value)} className="h-8 w-48 text-xs">
                <option value="all">Todas as etapas</option>
                {planTask && <option value={planTask.id}>Planejamento</option>}
                {steps.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </Select>
            </div>
          }
        >
          <div
            ref={logRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 40);
            }}
            className="-m-5 h-[460px] overflow-y-auto bg-black/40 p-4 font-mono text-[12px] leading-relaxed"
          >
            {events.length === 0 && <div className="text-zinc-600">Aguardando eventos…</div>}
            {events.map((e, i) => (
              <div key={i} className="flex gap-3 py-0.5">
                <span className="shrink-0 text-zinc-600">{new Date(e.createdAt).toLocaleTimeString('pt-BR')}</span>
                <span className={cn('w-16 shrink-0 text-[10px] tracking-wider uppercase', EVENT_STYLE[e.eventType] ?? 'text-zinc-500')}>{e.eventType}</span>
                <span className={cn('min-w-0 break-words whitespace-pre-wrap', EVENT_STYLE[e.eventType] ?? 'text-zinc-300')}>{e.message}</span>
              </div>
            ))}
          </div>
        </Card>

        <div className="space-y-6">
          <Card title="Missão original">
            <p className="text-sm whitespace-pre-wrap text-zinc-300">{m.prompt}</p>
            <div className="mt-4 space-y-1 text-xs text-muted">
              <div>Iniciada: {dateTime(m.startedAt)}</div>
              <div>Encerrada: {dateTime(m.completedAt)}</div>
              <div>Workspace: {m.isolate ? 'git worktree isolado' : 'pasta do projeto'}</div>
            </div>
          </Card>
          <Card title={<span className="flex items-center gap-2"><FileCode2 className="h-4 w-4 text-muted" /> Arquivos alterados</span>}>
            {files.length === 0 ? (
              <div className="text-xs text-muted">Nenhuma alteração registrada.</div>
            ) : (
              <ul className="max-h-60 space-y-1 overflow-y-auto font-mono text-xs">
                {files.map((f) => (
                  <li key={f} className="truncate text-zinc-300">
                    {f}
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3 text-[11px] text-muted">Somente nomes de arquivos são enviados ao servidor — o conteúdo fica no seu computador.</div>
          </Card>
          {selected !== 'all' && steps.find((t) => t.id === selected) && (
            <Card title="Detalhes da etapa">
              {(() => {
                const t = steps.find((x) => x.id === selected)!;
                return (
                  <div className="space-y-2 text-xs">
                    <p className="text-sm text-zinc-300">{t.description}</p>
                    <div className="text-muted">Por que este agente: {t.agentReason}</div>
                    <div className="text-muted">
                      Tentativas: {t.attempt}/{t.maxAttempts}
                    </div>
                    {t.selectedAgent && (
                      <div className="flex items-center gap-2 pt-1">
                        <AgentAvatar agent={t.selectedAgent} size={18} /> {AGENT_LABELS[t.selectedAgent as AgentType]}
                      </div>
                    )}
                    {['QUEUED', 'RUNNING', 'IN_REVIEW', 'TESTING', 'PLANNED', 'AWAITING_APPROVAL'].includes(t.status) && (
                      <Button size="sm" variant="danger" className="mt-2" loading={busy === `ct-${t.id}`} onClick={() => act(`ct-${t.id}`, () => api(`/tasks/${t.id}/cancel`, { method: 'POST' }))}>
                        Cancelar etapa
                      </Button>
                    )}
                  </div>
                );
              })()}
            </Card>
          )}
        </div>
      </div>

      {m.report && (
        <Card
          title="Relatório final"
          action={
            <button onClick={() => setShowReport(!showReport)} className="text-muted hover:text-fg">
              {showReport ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
          }
        >
          {showReport && (
            <div className="prose-nexus text-sm">
              <ReactMarkdown>{m.report}</ReactMarkdown>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

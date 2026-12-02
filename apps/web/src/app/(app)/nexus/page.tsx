'use client';

import { Brain, Crown, GitBranch, ShieldCheck, Sparkles, Wand2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import useSWR from 'swr';
import { AGENT_LABELS, type AgentType, EXECUTION_MODE_LABELS, type ExecutionMode, type MissionStatus } from '@adc/contracts';
import { ReadinessPanel } from '@/components/readiness';
import { type DraftMember, type DraftOrchestrator, newKey, presetTeam, TeamBuilder } from '@/components/team-builder';
import { AgentAvatar, MissionStatusBadge } from '@/components/status';
import { Badge, Button, Card, cn, Empty, ErrorBox, Label, Loading, PageHeader, Select, Textarea, Toggle } from '@/components/ui';
import { api, fetcher } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { type AgentView, useMe, useProjects, useReadiness } from '@/lib/hooks';

const EXAMPLES = [
  'Adicionar validação de CPF no formulário de cadastro, com testes unitários.',
  'Analise o módulo de autenticação e aponte riscos de segurança, sem alterar arquivos.',
  'Refatorar o serviço de pedidos para remover duplicação e manter os testes passando.',
  'Atualize o README com instruções de instalação e execução local.',
];

const MODE_HELP: Record<ExecutionMode, string> = {
  SUPERVISED: 'Você aprova o plano e cada etapa que altera arquivos.',
  HYBRID: 'Etapas de baixo risco rodam sozinhas; operações críticas pedem aprovação.',
  AUTONOMOUS: 'Executa o plano dentro dos limites autorizados. Políticas críticas continuam valendo.',
};

interface MissionRow {
  id: string;
  title: string;
  status: MissionStatus;
  mode: ExecutionMode;
  createdAt: string;
  project: { id: string; name: string };
  tasks: Array<{ id: string; status: string; kind: string; selectedAgent: string | null }>;
}

export default function NexusPage() {
  return (
    <Suspense>
      <NexusInner />
    </Suspense>
  );
}

function NexusInner() {
  const router = useRouter();
  const { data: me } = useMe();
  const { data: projects } = useProjects();
  const { data: readiness } = useReadiness();
  const { data: missions } = useSWR<MissionRow[]>('/missions?take=30', fetcher);

  const [projectId, setProjectId] = useState('');
  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState<ExecutionMode>('HYBRID');
  const [agent, setAgent] = useState<string>('default');
  const [planner, setPlanner] = useState<'orchestrator' | 'local-agent' | 'heuristic'>('orchestrator');
  const [orchestrator, setOrchestrator] = useState<DraftOrchestrator>({ agent: '', model: '' });
  const [team, setTeam] = useState<DraftMember[]>([]);
  const [saveDefault, setSaveDefault] = useState(true);
  const [maxRounds, setMaxRounds] = useState(6);
  const [isolate, setIsolate] = useState(true);
  const [review, setReview] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const { data: agentViews } = useSWR<AgentView[]>('/agents', fetcher);
  const search = useSearchParams();

  useEffect(() => {
    const wanted = search.get('project');
    if (wanted && projects?.some((p) => p.id === wanted)) setProjectId(wanted);
    else if (!projectId && projects?.length) setProjectId((projects.find((p) => p.device.online) ?? projects[0]).id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, search]);
  useEffect(() => {
    if (me?.settings.defaultMode) setMode(me.settings.defaultMode);
  }, [me?.settings.defaultMode]);

  const project = projects?.find((p) => p.id === projectId);
  const usable = useMemo(() => (readiness?.usableAgents ?? []).filter((a) => !project || project.settings.allowedAgents.includes(a)), [readiness, project]);
  const leaders = usable.filter((a) => agentViews?.some((v) => v.agentType === a && v.usable && v.capabilities.readOnlyMode));
  // Equipe inicial: a equipe padrão salva pelo usuário, senão uma IA full-stack por ferramenta disponível.
  useEffect(() => {
    if (!me) return;
    const saved = me.settings.orchestrator;
    if (!orchestrator.agent || !leaders.includes(orchestrator.agent)) {
      if (saved && leaders.includes(saved.agent)) setOrchestrator({ agent: saved.agent, model: saved.model ?? '' });
      else setOrchestrator({ agent: leaders.includes('claude-code') ? 'claude-code' : leaders[0] ?? '', model: '' });
    }
    setTeam((t) => {
      if (t.length && t.every((m) => usable.includes(m.agent))) return t;
      const fromSaved = (me.settings.team ?? []).filter((m) => usable.includes(m.agent));
      if (fromSaved.length) return fromSaved.map((m) => ({ key: newKey(), agent: m.agent, model: m.model ?? '', role: m.role, customRole: m.customRole ?? '', focus: m.focus ?? '' }));
      return presetTeam('solo', usable, usable);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usable.join(), leaders.join(), me?.id]);

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const m = await api<{ id: string }>('/missions', {
        method: 'POST',
        body: {
          projectId,
          prompt,
          mode,
          agentPreference: agent,
          planner,
          isolate: project?.isGitRepo ? isolate : false,
          reviewWithSecondAgent: review,
          ...(planner === 'orchestrator'
            ? {
                orchestratorAgent: orchestrator.agent || undefined,
                orchestratorModel: orchestrator.model.trim() || null,
                team: team.map((m) => ({
                  agent: m.agent,
                  model: m.model.trim() || null,
                  role: m.role,
                  customRole: m.role === 'custom' ? m.customRole.trim() || undefined : undefined,
                  focus: m.focus.trim() || undefined,
                })),
                maxRounds,
                saveTeamAsDefault: saveDefault,
              }
            : {}),
        },
      });
      router.push(`/missions/${m.id}`);
    } catch (e) {
      setError(e);
      setSubmitting(false);
    }
  };

  const canSubmit = Boolean(readiness?.ready && project?.device.online && prompt.trim().length >= 8 && (planner !== 'orchestrator' || (orchestrator.agent && team.length > 0)));

  return (
    <>
      <PageHeader eyebrow="Orquestrador" title={<span className="flex items-center gap-3"><span className="nexus-orb inline-block h-6 w-6 rounded-full" /> NEXUS</span>} description="Descreva a missão. O NEXUS planeja, escolhe agentes compatíveis, distribui para o seu computador, acompanha e consolida o resultado." />
      <ReadinessPanel />

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <Card className="relative overflow-hidden">
          <div className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full bg-violet-600/15 blur-3xl" />
          <div className="relative space-y-5">
            <div>
              <Label>Missão</Label>
              <Textarea
                rows={6}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Ex.: Implementar paginação no endpoint GET /pedidos, com testes e atualização da documentação da API."
                className="text-[15px]"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && canSubmit) void submit();
                }}
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {EXAMPLES.map((ex) => (
                  <button key={ex} onClick={() => setPrompt(ex)} className="rounded-full border border-line bg-white/[0.02] px-2.5 py-1 text-[11px] text-muted hover:border-violet-400/40 hover:text-fg">
                    {ex.slice(0, 48)}…
                  </button>
                ))}
              </div>
            </div>

            <div>
              <Label>Como o NEXUS deve conduzir</Label>
              <div className="grid gap-2 sm:grid-cols-3">
                {(
                  [
                    ['orchestrator', 'Orquestrador IA', 'Uma IA comanda: delega, confere e manda corrigir, rodada após rodada.', true],
                    ['local-agent', 'Plano fixo por IA', 'A IA monta um plano no início e o NEXUS executa as etapas.', false],
                    ['heuristic', 'Plano padrão', 'Análise → implementação → testes → revisão, sem IA no planejamento.', false],
                  ] as const
                ).map(([value, label, desc, rec]) => (
                  <button
                    key={value}
                    onClick={() => setPlanner(value)}
                    className={cn('rounded-xl border p-3 text-left transition', planner === value ? 'border-violet-400/50 bg-violet-500/10' : 'border-line bg-white/[0.02] hover:bg-white/[0.04]')}
                  >
                    <div className="flex items-center gap-2 text-sm font-medium">
                      {value === 'orchestrator' && <Crown className="h-3.5 w-3.5 text-amber-300" />}
                      {label}
                      {rec && <Badge tone="accent">recomendado</Badge>}
                    </div>
                    <div className="mt-1 text-[11px] leading-snug text-muted">{desc}</div>
                  </button>
                ))}
              </div>
            </div>

            {planner === 'orchestrator' && (
              <div className="space-y-3">
                <TeamBuilder usable={usable} views={agentViews ?? []} orchestrator={orchestrator} setOrchestrator={setOrchestrator} team={team} setTeam={setTeam} />
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex items-center gap-2">
                    <Label>Rodadas máx.</Label>
                    <Select value={String(maxRounds)} onChange={(e) => setMaxRounds(Number(e.target.value))} className="w-20">
                      {[3, 4, 5, 6, 8, 10, 12].map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-muted">
                    <input type="checkbox" checked={saveDefault} onChange={(e) => setSaveDefault(e.target.checked)} className="accent-violet-500" />
                    Salvar como minha equipe padrão
                  </label>
                </div>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label>Projeto</Label>
                <Select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  {(projects ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {p.device.name} {p.device.online ? '' : '(offline)'}
                    </option>
                  ))}
                </Select>
                {project && !project.device.online && <div className="mt-1 text-xs text-amber-300">O computador deste projeto está offline.</div>}
                {projects?.length === 0 && <div className="mt-1 text-xs text-muted">Autorize uma pasta de projeto no Desktop Agent.</div>}
              </div>
              <div>
                <Label>Agente</Label>
                <Select value={agent} onChange={(e) => setAgent(e.target.value)}>
                  <option value="default">Padrão {me?.settings.defaultAgent ? `(${AGENT_LABELS[me.settings.defaultAgent]})` : ''}</option>
                  {me?.settings.autoSelectAgent && <option value="auto">Automático (NEXUS escolhe)</option>}
                  {usable.map((a) => (
                    <option key={a} value={a}>
                      {AGENT_LABELS[a as AgentType]}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div>
              <Label>Modo de operação</Label>
              <div className="grid gap-2 sm:grid-cols-3">
                {(['SUPERVISED', 'HYBRID', 'AUTONOMOUS'] as ExecutionMode[]).map((m) => {
                  const disabled = m === 'AUTONOMOUS' && !me?.policy.allowAutonomousMode;
                  return (
                    <button
                      key={m}
                      disabled={disabled}
                      onClick={() => setMode(m)}
                      className={cn(
                        'rounded-xl border p-3 text-left transition',
                        mode === m ? 'border-violet-400/50 bg-violet-500/10' : 'border-line bg-white/[0.02] hover:bg-white/[0.04]',
                        disabled && 'cursor-not-allowed opacity-40',
                      )}
                    >
                      <div className="flex items-center gap-2 text-sm font-medium">
                        {EXECUTION_MODE_LABELS[m]}
                        {m === 'HYBRID' && <Badge tone="accent">recomendado</Badge>}
                      </div>
                      <div className="mt-1 text-[11px] leading-snug text-muted">{disabled ? 'Desabilitado pela política da empresa.' : MODE_HELP[m]}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-4 rounded-xl border border-line bg-black/20 p-4 sm:grid-cols-3">
              <div className="text-xs text-muted">
                <span className="flex items-center gap-1.5 text-sm text-fg">
                  <Brain className="h-3.5 w-3.5" /> Execução local
                </span>
                Tudo roda no seu computador, com as suas credenciais.
              </div>
              <Toggle checked={isolate && Boolean(project?.isGitRepo)} disabled={!project?.isGitRepo} onChange={setIsolate} label={<span className="flex items-center gap-1.5"><GitBranch className="h-3.5 w-3.5" /> Branch isolada</span>} description="Git worktree próprio; sem merge/push automático." />
              <Toggle checked={review} onChange={setReview} label={<span className="flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5" /> Revisão cruzada</span>} description="Outro agente revisa o trabalho, se disponível." />
            </div>

            <ErrorBox error={error} />
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-1.5 text-xs text-muted">
                {usable.map((a) => (
                  <AgentAvatar key={a} agent={a} size={20} />
                ))}
                <span className="ml-1">{usable.length ? `${usable.length} agente(s) disponível(is)` : 'Nenhum agente disponível'}</span>
              </div>
              <Button variant="primary" size="lg" disabled={!canSubmit} loading={submitting} onClick={submit} icon={<Wand2 className="h-4 w-4" />}>
                Lançar missão
              </Button>
            </div>
          </div>
        </Card>

        <Card title="Missões" subtitle="Últimas 30" className="max-h-[720px] overflow-hidden">
          {!missions ? (
            <Loading />
          ) : missions.length === 0 ? (
            <Empty icon={<Sparkles className="h-6 w-6" />} title="Nenhuma missão ainda" />
          ) : (
            <div className="-mx-5 -my-5 max-h-[640px] divide-y divide-line overflow-y-auto">
              {missions.map((m) => {
                const agents = [...new Set(m.tasks.filter((t) => t.kind !== 'PLAN').map((t) => t.selectedAgent).filter(Boolean))];
                return (
                  <Link key={m.id} href={`/missions/${m.id}`} className="block px-5 py-3 hover:bg-white/[0.03]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="line-clamp-2 text-sm">{m.title}</div>
                      <MissionStatusBadge status={m.status} />
                    </div>
                    <div className="mt-1.5 flex items-center gap-2 text-[11px] text-muted">
                      {agents.map((a) => (
                        <AgentAvatar key={a} agent={a} size={16} />
                      ))}
                      <span>{m.project.name}</span>·<span>{EXECUTION_MODE_LABELS[m.mode]}</span>·<span>{timeAgo(m.createdAt)}</span>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}

'use client';

import { FolderGit2, FolderPlus, GitBranch, Globe, Laptop, Save, Sparkles, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { AGENT_LABELS, AGENT_TYPES, type AgentType } from '@adc/contracts';
import { NewProjectDialog } from '@/components/new-project';
import { AgentAvatar } from '@/components/status';
import { Badge, Button, Card, cn, Dot, Empty, ErrorBox, Input, Label, Loading, PageHeader, Select, Toggle } from '@/components/ui';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { type ProjectView, useDevices, useProjects } from '@/lib/hooks';

function ProjectSettings({ project, onSaved }: { project: ProjectView; onSaved: () => void }) {
  const [name, setName] = useState(project.name);
  const [allowed, setAllowed] = useState<AgentType[]>(project.settings.allowedAgents);
  const [isolate, setIsolate] = useState(project.settings.isolateMissions);
  const [testHint, setTestHint] = useState(project.settings.testCommandHint ?? '');
  const [sensitive, setSensitive] = useState(project.settings.sensitive);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api(`/projects/${project.id}`, { method: 'PATCH', body: { name, settings: { allowedAgents: allowed, isolateMissions: isolate, testCommandHint: testHint || undefined, sensitive } } });
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="mt-4 space-y-4 border-t border-line pt-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label>Nome de exibição</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <Label hint="(sugestão para os agentes)">Comando de testes</Label>
          <Input value={testHint} onChange={(e) => setTestHint(e.target.value)} placeholder="npm test" />
        </div>
      </div>
      <div>
        <Label>Agentes permitidos neste projeto</Label>
        <div className="flex flex-wrap gap-2">
          {AGENT_TYPES.map((a) => (
            <button
              key={a}
              onClick={() => setAllowed(allowed.includes(a) ? allowed.filter((x) => x !== a) : [...allowed, a])}
              className={cn('flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs', allowed.includes(a) ? 'border-violet-400/50 bg-violet-500/10' : 'border-line text-muted')}
            >
              <AgentAvatar agent={a} size={16} /> {AGENT_LABELS[a]}
            </button>
          ))}
        </div>
      </div>
      <Toggle checked={isolate} onChange={setIsolate} disabled={!project.isGitRepo} label="Isolar missões em git worktree" description="Cada missão trabalha em uma branch própria (nexus/…). Merge e push nunca são automáticos." />
      <Toggle checked={sensitive} onChange={setSensitive} label="Projeto sensível" description="Marca o projeto para revisão reforçada (recomenda-se o modo supervisionado)." />
      <ErrorBox error={error} />
      <div className="flex justify-end">
        <Button variant="primary" icon={<Save className="h-4 w-4" />} loading={saving} onClick={save}>
          Salvar
        </Button>
      </div>
    </div>
  );
}

export default function ProjectsPage() {
  const { data: projects, mutate } = useProjects();
  const { data: devices } = useDevices();
  const [deviceId, setDeviceId] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const online = (devices ?? []).filter((d) => d.status === 'ONLINE');

  const requestAdd = async () => {
    setError(null);
    setMessage(null);
    try {
      const r = await api<{ message: string }>('/projects', { method: 'POST', body: { deviceId: deviceId || online[0]?.id } });
      setMessage(r.message);
    } catch (e) {
      setError(e);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="Projetos"
        title="Projetos locais"
        description="Pastas autorizadas nos seus computadores. O servidor guarda apenas referências — os arquivos nunca saem da sua máquina."
        actions={
          <div className="flex items-center gap-2">
            {online.length > 1 && (
              <Select value={deviceId} onChange={(e) => setDeviceId(e.target.value)} className="w-48">
                {online.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            )}
            <Button disabled={online.length === 0} onClick={requestAdd}>
              Escolher pasta no computador
            </Button>
            <Button variant="primary" icon={<FolderPlus className="h-4 w-4" />} onClick={() => setCreating(true)}>
              Novo projeto
            </Button>
          </div>
        }
      />
      <NewProjectDialog open={creating} onClose={() => setCreating(false)} onCreated={() => void mutate()} />
      {message && <div className="mb-4 rounded-lg border border-violet-400/30 bg-violet-500/10 px-4 py-3 text-sm text-violet-200">📂 {message}</div>}
      <ErrorBox error={error} />
      {!projects ? (
        <Loading />
      ) : projects.length === 0 ? (
        <Empty icon={<FolderGit2 className="h-7 w-7" />} title="Nenhum projeto autorizado">
          Clique em “Adicionar pasta”: o seletor abrirá no seu computador para você escolher o diretório. Você também pode adicionar pelo próprio Desktop Agent.
        </Empty>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {projects.map((p) => (
            <Card key={p.id}>
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-white/5">
                  <FolderGit2 className="h-5 w-5 text-violet-300" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <div className="truncate font-medium">{p.name}</div>
                    {p.settings.sensitive && <Badge tone="warn">sensível</Badge>}
                  </div>
                  <div className="truncate font-mono text-xs text-muted">{p.localPath}</div>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                    <span className="flex items-center gap-1">
                      <Laptop className="h-3 w-3" /> {p.device.name} <Dot tone={p.device.online ? 'ok' : 'neutral'} />
                    </span>
                    {p.isGitRepo ? (
                      <Badge tone="info">
                        <GitBranch className="h-3 w-3" /> {p.currentBranch}
                      </Badge>
                    ) : (
                      <Badge>sem git</Badge>
                    )}
                    {p.repositoryUrl && (
                      <span className="flex items-center gap-1 truncate">
                        <Globe className="h-3 w-3" /> {p.repositoryUrl.replace(/^https?:\/\//, '')}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <div className="mt-4 flex items-center justify-between">
                <div className="flex items-center gap-1">
                  {p.settings.allowedAgents.map((a) => (
                    <AgentAvatar key={a} agent={a} size={18} />
                  ))}
                  <span className="ml-2 text-xs text-muted">
                    {p.missionCount} missão(ões){p.lastMission && ` · última ${timeAgo(p.lastMission.createdAt)}`}
                  </span>
                </div>
                <div className="flex gap-1">
                  <Link href="/nexus">
                    <Button size="sm" icon={<Sparkles className="h-3.5 w-3.5" />}>
                      Missão
                    </Button>
                  </Link>
                  <Button size="sm" variant="ghost" onClick={() => setOpen(open === p.id ? null : p.id)}>
                    Configurar
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                    onClick={async () => {
                      if (!confirm(`Remover "${p.name}" do AI Dev Center? Nenhum arquivo será apagado.`)) return;
                      await api(`/projects/${p.id}`, { method: 'DELETE' });
                      void mutate();
                    }}
                  />
                </div>
              </div>
              {open === p.id && (
                <ProjectSettings
                  project={p}
                  onSaved={() => {
                    setOpen(null);
                    void mutate();
                  }}
                />
              )}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

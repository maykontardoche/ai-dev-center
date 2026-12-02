'use client';

import { Activity, Database, Layers, Monitor, Save, Server, ShieldOff, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { AGENT_LABELS, AGENT_TYPES, EXECUTION_MODE_LABELS, type ExecutionMode, type OrgPolicy } from '@adc/contracts';
import { AgentAvatar, AgentStateBadge } from '@/components/status';
import { Badge, Button, Card, cn, Dot, ErrorBox, Input, Label, Loading, PageHeader, Select, Stat, Toggle } from '@/components/ui';
import { api, fetcher } from '@/lib/api';
import { duration, pct, timeAgo } from '@/lib/format';
import type { DeviceView } from '@/lib/hooks';

interface Health {
  version: string;
  uptimeSec: number;
  services: Record<string, { status: string; latencyMs?: number; counts?: Record<string, number> | null }>;
  onlineDevices: number;
  activeTasks: number;
  pendingApprovals: number;
  activeSessions: number;
  memoryMb: number;
}
interface Stats {
  users: number;
  devices: number;
  onlineDevices: number;
  successRate: number | null;
  avgDurationMs: number | null;
  tasksByAgent: Array<{ agent: string | null; status: string; count: number }>;
  daily: Array<{ date: string; completed: number; failed: number; total: number }>;
}
interface UserRow {
  id: string;
  name: string;
  email: string;
  role: 'ADMIN' | 'DEVELOPER' | 'AUDITOR';
  status: 'ACTIVE' | 'BLOCKED';
  identityProvider: string;
  lastLoginAt: string | null;
  deviceCount: number;
  missionCount: number;
}

const TABS = ['Visão geral', 'Usuários', 'Dispositivos', 'Políticas'] as const;

function Overview() {
  const { data: health } = useSWR<Health>('/admin/health', fetcher, { refreshInterval: 10_000 });
  const { data: stats } = useSWR<Stats>('/admin/stats?days=14', fetcher, { refreshInterval: 60_000 });
  if (!health || !stats) return <Loading />;
  const max = Math.max(1, ...stats.daily.map((d) => d.total));
  const agentTotals = AGENT_TYPES.map((a) => ({ agent: a, total: stats.tasksByAgent.filter((t) => t.agent === a).reduce((s, t) => s + t.count, 0) }));
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Usuários ativos" value={stats.users} icon={<Users className="h-4 w-4" />} tone="accent" />
        <Stat label="Dispositivos online" value={`${health.onlineDevices}/${stats.devices}`} icon={<Monitor className="h-4 w-4" />} tone="ok" />
        <Stat label="Taxa de sucesso (14d)" value={pct(stats.successRate)} icon={<Activity className="h-4 w-4" />} tone="info" hint={`duração média ${duration(stats.avgDurationMs)}`} />
        <Stat label="Tarefas ativas" value={health.activeTasks} icon={<Layers className="h-4 w-4" />} tone="warn" hint={`${health.pendingApprovals} aprovação(ões) pendente(s)`} />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Saúde dos serviços" subtitle={`v${health.version} · no ar há ${duration(health.uptimeSec * 1000)} · ${health.memoryMb} MB`}>
          <div className="space-y-3">
            {Object.entries(health.services).map(([name, s]) => (
              <div key={name} className="flex items-center gap-3 text-sm">
                {name === 'database' ? <Database className="h-4 w-4 text-muted" /> : <Server className="h-4 w-4 text-muted" />}
                <span className="flex-1 capitalize">{name === 'database' ? 'PostgreSQL' : name === 'redis' ? 'Redis' : name === 'queue' ? 'Fila BullMQ' : 'API'}</span>
                {s.latencyMs != null && <span className="text-xs text-muted">{s.latencyMs} ms</span>}
                <Badge tone={s.status === 'up' ? 'ok' : 'bad'}>
                  <Dot tone={s.status === 'up' ? 'ok' : 'bad'} /> {s.status}
                </Badge>
              </div>
            ))}
            {health.services.queue?.counts && (
              <div className="grid grid-cols-3 gap-2 border-t border-line pt-3 text-center text-xs">
                {Object.entries(health.services.queue.counts).map(([k, v]) => (
                  <div key={k}>
                    <div className="text-lg font-semibold">{v}</div>
                    <div className="text-muted">{k}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>
        <Card title="Execuções por dia" subtitle="Últimos 14 dias" className="lg:col-span-2">
          <div className="flex h-44 items-end gap-1.5">
            {stats.daily.map((d) => (
              <div key={d.date} className="group flex flex-1 flex-col items-center gap-1" title={`${d.date}: ${d.completed} ok, ${d.failed} falhas`}>
                <div className="flex w-full flex-1 flex-col justify-end overflow-hidden rounded-t-md">
                  <div className="w-full bg-red-400/70" style={{ height: `${(d.failed / max) * 100}%` }} />
                  <div className="w-full bg-gradient-to-t from-violet-500 to-cyan-400" style={{ height: `${((d.total - d.failed) / max) * 100}%` }} />
                </div>
                <span className="text-[9px] text-muted">{d.date.slice(8)}</span>
              </div>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-4 border-t border-line pt-3">
            {agentTotals.map((a) => (
              <div key={a.agent} className="flex items-center gap-2 text-xs">
                <AgentAvatar agent={a.agent} size={18} /> {AGENT_LABELS[a.agent]}: <span className="font-semibold">{a.total}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>
      <div className="rounded-xl border border-line bg-white/[0.02] p-4 text-xs text-muted">
        🔒 Administradores veem apenas metadados operacionais. Conteúdo de projetos, saídas de terminal e credenciais dos colaboradores não são acessíveis por este painel.
      </div>
    </div>
  );
}

function UsersTab() {
  const { data, mutate } = useSWR<UserRow[]>('/admin/users', fetcher);
  const [error, setError] = useState<unknown>(null);
  const patch = async (id: string, body: Record<string, string>) => {
    setError(null);
    try {
      await api(`/admin/users/${id}`, { method: 'PATCH', body });
      void mutate();
    } catch (e) {
      setError(e);
    }
  };
  if (!data) return <Loading />;
  return (
    <Card>
      <ErrorBox error={error} />
      <div className="-m-5 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left text-xs text-muted">
            <tr>
              <th className="px-5 py-3 font-medium">Usuário</th>
              <th className="px-3 py-3 font-medium">Papel</th>
              <th className="px-3 py-3 font-medium">Status</th>
              <th className="px-3 py-3 font-medium">Dispositivos</th>
              <th className="px-3 py-3 font-medium">Missões</th>
              <th className="px-5 py-3 font-medium">Último login</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.map((u) => (
              <tr key={u.id}>
                <td className="px-5 py-3">
                  <div className="font-medium">{u.name}</div>
                  <div className="text-xs text-muted">
                    {u.email} · {u.identityProvider}
                  </div>
                </td>
                <td className="px-3 py-3">
                  <Select value={u.role} onChange={(e) => patch(u.id, { role: e.target.value })} className="h-8 w-36 text-xs">
                    <option value="ADMIN">Administrador</option>
                    <option value="DEVELOPER">Desenvolvedor</option>
                    <option value="AUDITOR">Auditor</option>
                  </Select>
                </td>
                <td className="px-3 py-3">
                  <Button size="sm" variant={u.status === 'ACTIVE' ? 'ghost' : 'danger'} onClick={() => patch(u.id, { status: u.status === 'ACTIVE' ? 'BLOCKED' : 'ACTIVE' })}>
                    {u.status === 'ACTIVE' ? 'Ativo · bloquear' : 'Bloqueado · reativar'}
                  </Button>
                </td>
                <td className="px-3 py-3 text-muted">{u.deviceCount}</td>
                <td className="px-3 py-3 text-muted">{u.missionCount}</td>
                <td className="px-5 py-3 text-xs text-muted">{timeAgo(u.lastLoginAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function DevicesTab() {
  const { data, mutate } = useSWR<DeviceView[]>('/admin/devices', fetcher);
  if (!data) return <Loading />;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {data.map((d) => (
        <Card key={d.id} className={cn(d.status === 'REVOKED' && 'opacity-50')}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 font-medium">
                <Dot tone={d.status === 'ONLINE' ? 'ok' : d.status === 'REVOKED' ? 'bad' : 'neutral'} /> {d.name}
              </div>
              <div className="mt-0.5 text-xs text-muted">
                {d.user?.name} · {d.operatingSystem} · v{d.desktopAgentVersion} · visto {timeAgo(d.lastSeenAt)}
              </div>
            </div>
            {d.status !== 'REVOKED' ? (
              <Button
                size="sm"
                variant="danger"
                icon={<ShieldOff className="h-3.5 w-3.5" />}
                onClick={async () => {
                  if (!confirm(`Revogar ${d.name} de ${d.user?.name}?`)) return;
                  await api(`/devices/${d.id}`, { method: 'DELETE' });
                  void mutate();
                }}
              >
                Revogar
              </Button>
            ) : (
              <Badge tone="bad">revogado</Badge>
            )}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {d.agents.map((a) => (
              <span key={a.agentType} className="flex items-center gap-1.5 text-xs">
                <AgentAvatar agent={a.agentType} size={16} /> <AgentStateBadge state={a.state} />
              </span>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}

function PolicyTab() {
  const { data, mutate } = useSWR<OrgPolicy>('/admin/policy', fetcher);
  const [p, setP] = useState<OrgPolicy | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (data) setP(data);
  }, [data]);
  if (!p) return <Loading />;
  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await api('/admin/policy', { method: 'PUT', body: p });
      await mutate();
      setSaved(true);
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };
  const num = (k: keyof OrgPolicy) => (e: React.ChangeEvent<HTMLInputElement>) => setP({ ...p, [k]: Number(e.target.value) });
  return (
    <Card title="Política corporativa" subtitle="Aplicada no backend e no Desktop Agent de todos os colaboradores">
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-5">
          <div>
            <Label>Agentes permitidos na empresa</Label>
            <div className="flex flex-wrap gap-2">
              {AGENT_TYPES.map((a) => (
                <button
                  key={a}
                  onClick={() => setP({ ...p, allowedAgents: p.allowedAgents.includes(a) ? p.allowedAgents.filter((x) => x !== a) : [...p.allowedAgents, a] })}
                  className={cn('flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs', p.allowedAgents.includes(a) ? 'border-violet-400/50 bg-violet-500/10' : 'border-line text-muted')}
                >
                  <AgentAvatar agent={a} size={16} /> {AGENT_LABELS[a]}
                </button>
              ))}
            </div>
          </div>
          <div>
            <Label>Modo padrão</Label>
            <Select value={p.defaultMode} onChange={(e) => setP({ ...p, defaultMode: e.target.value as ExecutionMode })}>
              {(['SUPERVISED', 'HYBRID', 'AUTONOMOUS'] as ExecutionMode[]).map((m) => (
                <option key={m} value={m}>
                  {EXECUTION_MODE_LABELS[m]}
                </option>
              ))}
            </Select>
          </div>
          <Toggle checked={p.allowAutonomousMode} onChange={(v) => setP({ ...p, allowAutonomousMode: v })} label="Permitir modo autônomo" description="Mesmo habilitado, operações críticas continuam exigindo aprovação." />
          <Toggle checked={p.allowRemoteTerminal} onChange={(v) => setP({ ...p, allowRemoteTerminal: v })} label="Permitir terminal pelo painel" description="Colaboradores podem abrir terminais nos próprios computadores pelo navegador." />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <Label>Duração máx. por tarefa (min)</Label>
            <Input type="number" min={1} max={240} value={p.maxTaskDurationMinutes} onChange={num('maxTaskDurationMinutes')} />
          </div>
          <div>
            <Label>Tarefas paralelas por dispositivo</Label>
            <Input type="number" min={1} max={8} value={p.maxParallelTasksPerDevice} onChange={num('maxParallelTasksPerDevice')} />
          </div>
          <div>
            <Label>Tentativas por tarefa</Label>
            <Input type="number" min={1} max={5} value={p.maxTaskAttempts} onChange={num('maxTaskAttempts')} />
          </div>
          <div>
            <Label>Retenção de auditoria (dias)</Label>
            <Input type="number" min={30} max={3650} value={p.auditRetentionDays} onChange={num('auditRetentionDays')} />
          </div>
          <div className="col-span-2 rounded-lg bg-black/30 p-3 text-xs text-muted">Aprovação humana para operações críticas (push, merge, deploy, publicação, migrações, comandos destrutivos) é obrigatória e não pode ser desligada.</div>
        </div>
      </div>
      <ErrorBox error={error} />
      <div className="mt-6 flex items-center justify-end gap-3">
        {saved && <span className="text-xs text-emerald-300">Política salva e enviada aos dispositivos online.</span>}
        <Button variant="primary" icon={<Save className="h-4 w-4" />} loading={saving} onClick={save}>
          Salvar política
        </Button>
      </div>
    </Card>
  );
}

export default function AdminPage() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Visão geral');
  return (
    <>
      <PageHeader eyebrow="Administração" title="Plataforma" description="Saúde, usuários, dispositivos e políticas corporativas." />
      <div className="mb-6 flex gap-1 rounded-xl border border-line bg-white/[0.02] p-1">
        {TABS.map((t) => (
          <button key={t} onClick={() => setTab(t)} className={cn('flex-1 rounded-lg px-3 py-1.5 text-sm transition', tab === t ? 'bg-white/[0.08] text-fg' : 'text-muted hover:text-fg')}>
            {t}
          </button>
        ))}
      </div>
      {tab === 'Visão geral' && <Overview />}
      {tab === 'Usuários' && <UsersTab />}
      {tab === 'Dispositivos' && <DevicesTab />}
      {tab === 'Políticas' && <PolicyTab />}
    </>
  );
}

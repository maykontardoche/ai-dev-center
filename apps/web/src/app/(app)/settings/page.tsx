'use client';

import { LogOut, Monitor } from 'lucide-react';
import { useState } from 'react';
import useSWR from 'swr';
import { AGENT_LABELS, type AgentType, EXECUTION_MODE_LABELS, type ExecutionMode } from '@adc/contracts';
import { Badge, Button, Card, Label, PageHeader, Select, Toggle } from '@/components/ui';
import { api, fetcher } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { useMe, useReadiness } from '@/lib/hooks';

interface SessionRow {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
}

export default function SettingsPage() {
  const { data: me, mutate } = useMe();
  const { data: readiness } = useReadiness();
  const { data: sessions, mutate: mutateSessions } = useSWR<SessionRow[]>('/auth/sessions', fetcher);
  const [saving, setSaving] = useState(false);

  const update = async (patch: Record<string, unknown>) => {
    setSaving(true);
    try {
      await api('/users/me/settings', { method: 'PATCH', body: patch });
      await mutate();
    } finally {
      setSaving(false);
    }
  };

  if (!me) return null;
  const agents = (me.policy.allowedAgents as AgentType[]).filter((a) => readiness?.usableAgents.includes(a) || me.settings.defaultAgent === a);

  return (
    <>
      <PageHeader eyebrow="Preferências" title="Configurações" description="Preferências pessoais do NEXUS. Políticas da empresa sempre têm precedência." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Agentes" subtitle="Como o NEXUS escolhe quem executa cada etapa">
          <div className="space-y-5">
            <div>
              <Label>Agente padrão</Label>
              <Select value={me.settings.defaultAgent ?? ''} disabled={saving} onChange={(e) => update({ defaultAgent: e.target.value || null })}>
                <option value="">— nenhum —</option>
                {agents.map((a) => (
                  <option key={a} value={a}>
                    {AGENT_LABELS[a]}
                  </option>
                ))}
              </Select>
              <div className="mt-1 text-xs text-muted">Somente agentes instalados e autenticados aparecem aqui.</div>
            </div>
            <Toggle
              checked={me.settings.autoSelectAgent}
              disabled={saving}
              onChange={(v) => update({ autoSelectAgent: v })}
              label="Permitir seleção automática pelo NEXUS"
              description="O NEXUS pode escolher outro agente disponível quando o padrão não suportar a etapa ou estiver indisponível. Nunca usa agentes não autenticados."
            />
          </div>
        </Card>
        <Card title="Execução" subtitle="Modo padrão para novas missões">
          <Label>Modo padrão</Label>
          <Select value={me.settings.defaultMode ?? me.policy.defaultMode} disabled={saving} onChange={(e) => update({ defaultMode: e.target.value })}>
            {(['SUPERVISED', 'HYBRID', 'AUTONOMOUS'] as ExecutionMode[]).map((m) => (
              <option key={m} value={m} disabled={m === 'AUTONOMOUS' && !me.policy.allowAutonomousMode}>
                {EXECUTION_MODE_LABELS[m]}
                {m === 'AUTONOMOUS' && !me.policy.allowAutonomousMode ? ' (bloqueado pela política)' : ''}
              </option>
            ))}
          </Select>
          <div className="mt-4 rounded-lg bg-black/30 p-3 text-xs text-muted">
            Independentemente do modo: push, merge, deploy, publicação de pacotes, migrações e comandos destrutivos sempre exigem aprovação humana.
          </div>
        </Card>
        <Card title="Conta">
          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted">Nome</span>
              {me.name}
            </div>
            <div className="flex justify-between">
              <span className="text-muted">E-mail</span>
              {me.email}
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Papel</span>
              <Badge tone="accent">{me.role}</Badge>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Identidade</span>
              {me.identityProvider}
            </div>
          </div>
        </Card>
        <Card title="Sessões ativas" subtitle="Encerre acessos que você não reconhece">
          <div className="space-y-2">
            {(sessions ?? []).map((s) => (
              <div key={s.id} className="flex items-center gap-3 rounded-lg border border-line p-2.5 text-xs">
                <Monitor className="h-4 w-4 text-muted" />
                <div className="min-w-0 flex-1">
                  <div className="truncate">{s.userAgent?.replace(/\(.*?\)/g, '').slice(0, 60) || 'Navegador'}</div>
                  <div className="text-muted">
                    {s.ipAddress} · ativo {timeAgo(s.lastUsedAt)}
                  </div>
                </div>
                {s.current ? (
                  <Badge tone="ok">esta sessão</Badge>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<LogOut className="h-3.5 w-3.5" />}
                    onClick={async () => {
                      await api(`/auth/sessions/${s.id}`, { method: 'DELETE' });
                      void mutateSessions();
                    }}
                  >
                    Encerrar
                  </Button>
                )}
              </div>
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}

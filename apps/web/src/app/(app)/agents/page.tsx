'use client';

import { Bot, Check, ExternalLink, Minus, RefreshCw, Star } from 'lucide-react';
import { useState } from 'react';
import useSWR from 'swr';
import { AGENT_LABELS, AGENT_TYPES, type AgentCapabilities, type AgentType } from '@adc/contracts';
import { AgentAvatar, AgentStateBadge } from '@/components/status';
import { Badge, Button, Card, cn, Empty, Loading, PageHeader } from '@/components/ui';
import { api, fetcher } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { type AgentView, useDevices, useMe } from '@/lib/hooks';

const CAPS: Array<[keyof AgentCapabilities, string]> = [
  ['headlessExecution', 'Execução automatizada'],
  ['interactiveSession', 'Sessão interativa'],
  ['streamingEvents', 'Eventos em tempo real'],
  ['readOnlyMode', 'Somente leitura garantido'],
  ['workspaceWrite', 'Escrita no projeto'],
  ['structuredOutput', 'Saída estruturada'],
  ['codeReview', 'Revisão de código'],
  ['resumeSession', 'Retomar sessão'],
];

const DOCS: Record<AgentType, { url: string; install: string; login: string }> = {
  'claude-code': { url: 'https://code.claude.com/docs', install: 'npm install -g @anthropic-ai/claude-code', login: 'claude auth login' },
  codex: { url: 'https://developers.openai.com/codex/cli', install: 'npm install -g @openai/codex', login: 'codex login' },
  copilot: { url: 'https://docs.github.com/copilot/how-tos/copilot-cli', install: 'winget install GitHub.Copilot', login: 'copilot login' },
  gemini: { url: 'https://github.com/google-gemini/gemini-cli', install: 'npm install -g @google/gemini-cli', login: 'gemini (e conclua o login Google)' },
  cursor: { url: 'https://cursor.com/docs/cli', install: 'Veja cursor.com/docs/cli', login: 'cursor-agent login' },
};

export default function AgentsPage() {
  const { data: me, mutate: mutateMe } = useMe();
  const { data: agents, mutate } = useSWR<AgentView[]>('/agents', fetcher);
  const { data: devices } = useDevices();
  const [detecting, setDetecting] = useState(false);

  const setDefault = async (agent: AgentType) => {
    await api('/users/me/settings', { method: 'PATCH', body: { defaultAgent: agent } });
    void mutateMe();
  };

  const detect = async () => {
    setDetecting(true);
    try {
      for (const d of (devices ?? []).filter((x) => x.status === 'ONLINE')) await api('/agents/detect', { method: 'POST', body: { deviceId: d.id } });
      setTimeout(() => void mutate(), 4000);
    } finally {
      setTimeout(() => setDetecting(false), 4000);
    }
  };

  const byType = new Map<AgentType, AgentView[]>();
  for (const a of agents ?? []) byType.set(a.agentType, [...(byType.get(a.agentType) ?? []), a]);

  return (
    <>
      <PageHeader
        eyebrow="Integrações"
        title="Agentes de IA"
        description="Claude Code, Codex e Cursor são opcionais individualmente — você precisa de pelo menos um instalado e autenticado. Cada adaptador declara exatamente o que suporta."
        actions={
          <Button icon={<RefreshCw className={cn('h-4 w-4', detecting && 'animate-spin')} />} onClick={detect} disabled={detecting}>
            Detectar novamente
          </Button>
        }
      />
      {!agents ? (
        <Loading />
      ) : agents.length === 0 ? (
        <Empty icon={<Bot className="h-7 w-7" />} title="Nenhuma detecção ainda">
          Abra o Desktop Agent em um computador pareado para detectar as ferramentas instaladas.
        </Empty>
      ) : (
        <div className="grid gap-5 xl:grid-cols-3">
          {AGENT_TYPES.map((type) => {
            const rows = byType.get(type) ?? [];
            const best = rows.find((r) => r.usable) ?? rows[0];
            const isDefault = me?.settings.defaultAgent === type;
            const allowed = me?.policy.allowedAgents.includes(type);
            return (
              <Card key={type} className={cn(isDefault && 'border-violet-400/40')}>
                <div className="flex items-start gap-3">
                  <AgentAvatar agent={type} size={40} />
                  <div className="flex-1">
                    <div className="flex items-center gap-2 font-medium">
                      {AGENT_LABELS[type]}
                      {isDefault && (
                        <Badge tone="accent">
                          <Star className="h-3 w-3" /> padrão
                        </Badge>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      {best ? <AgentStateBadge state={best.state} /> : <Badge>não detectado</Badge>}
                      {!allowed && <Badge tone="bad">bloqueado pela política</Badge>}
                      {best?.version && <span className="text-xs text-muted">v{best.version}</span>}
                    </div>
                  </div>
                </div>

                {best?.unavailableReason && <div className="mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-200">{best.unavailableReason}</div>}
                {best?.authMethod && best.authStatus === 'AUTHENTICATED' && (
                  <div className="mt-3 text-xs text-muted">
                    Autenticação: {best.authMethod === 'subscription' ? 'assinatura/conta do usuário' : best.authMethod === 'api-key' ? 'chave de API (cobrança por uso)' : best.authMethod === 'enterprise' ? 'provedor corporativo' : 'desconhecida'}
                  </div>
                )}

                <div className="mt-4 space-y-1.5">
                  {CAPS.map(([k, label]) => {
                    const on = Boolean(best?.capabilities[k]);
                    return (
                      <div key={k} className="flex items-center gap-2 text-xs">
                        {on ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Minus className="h-3.5 w-3.5 text-zinc-600" />}
                        <span className={on ? 'text-zinc-300' : 'text-zinc-600'}>{label}</span>
                      </div>
                    );
                  })}
                </div>

                {best?.components && best.components.length > 0 && (
                  <div className="mt-4 space-y-1 border-t border-line pt-3">
                    {best.components.map((c) => (
                      <div key={c.name} className="flex justify-between text-xs">
                        <span className="text-muted">{c.name}</span>
                        <span className={c.detected ? 'text-emerald-300' : 'text-zinc-600'}>{c.detected ? `detectado${c.version ? ` v${c.version}` : ''}` : 'não detectado'}</span>
                      </div>
                    ))}
                  </div>
                )}
                {best?.capabilities.notes.length ? (
                  <ul className="mt-3 space-y-1 border-t border-line pt-3 text-[11px] text-muted">
                    {best.capabilities.notes.map((n) => (
                      <li key={n}>• {n}</li>
                    ))}
                  </ul>
                ) : null}

                {!best?.usable && (
                  <div className="mt-4 space-y-1 rounded-lg bg-black/40 p-3 font-mono text-[11px] text-zinc-400">
                    <div># instalar</div>
                    <div className="text-cyan-300">{DOCS[type].install}</div>
                    <div className="mt-1"># autenticar (fluxo oficial, credenciais ficam locais)</div>
                    <div className="text-cyan-300">{DOCS[type].login}</div>
                  </div>
                )}

                <div className="mt-4 flex items-center justify-between">
                  <a href={DOCS[type].url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs text-muted hover:text-fg">
                    Documentação <ExternalLink className="h-3 w-3" />
                  </a>
                  {best?.usable && !isDefault && allowed && (
                    <Button size="sm" onClick={() => setDefault(type)} icon={<Star className="h-3.5 w-3.5" />}>
                      Tornar padrão
                    </Button>
                  )}
                </div>
                {rows.length > 1 && (
                  <div className="mt-3 border-t border-line pt-3 text-[11px] text-muted">
                    {rows.map((r) => (
                      <div key={r.id}>
                        {r.deviceName}: {r.state} · {timeAgo(r.detectedAt)}
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}

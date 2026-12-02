'use client';

import { Download, KeyRound, Laptop, Monitor, ShieldOff, Terminal } from 'lucide-react';
import Link from 'next/link';
import { AgentAvatar, AgentStateBadge } from '@/components/status';
import { Badge, Button, Card, Dot, Empty, Loading, PageHeader } from '@/components/ui';
import { api, API_URL } from '@/lib/api';
import { dateTime, timeAgo } from '@/lib/format';
import { useDevices } from '@/lib/hooks';

export default function DevicesPage() {
  const { data, mutate } = useDevices();

  return (
    <>
      <PageHeader
        eyebrow="Dispositivos"
        title="Seus computadores"
        description="Cada computador tem identidade própria vinculada a você. A conexão é sempre iniciada pelo Desktop Agent — nenhuma porta é aberta na sua máquina."
        actions={
          <Link href="/pair">
            <Button variant="primary" icon={<KeyRound className="h-4 w-4" />}>
              Tenho um código
            </Button>
          </Link>
        }
      />

      <Card title="Instalar o Desktop Agent" className="mb-6" subtitle="Windows 10/11 · instalador corporativo assinado">
        <div className="grid gap-6 md:grid-cols-3">
          {[
            { n: 1, t: 'Baixe e instale', d: 'Instalação por usuário, sem privilégios de administrador.', extra: <Button size="sm" className="mt-2" icon={<Download className="h-3.5 w-3.5" />} onClick={() => alert('Publique o instalador gerado por `pnpm --filter @adc/desktop dist:win` no seu portal interno.')}>Baixar para Windows</Button> },
            { n: 2, t: 'Informe o servidor', d: <>No app, use a URL da API: <code className="rounded bg-white/5 px-1">{API_URL}</code></> },
            { n: 3, t: 'Confirme o código', d: 'O app abre esta página com o código. Confira e aprove.' },
          ].map((s) => (
            <div key={s.n} className="flex gap-3">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-500/20 text-xs font-semibold text-violet-200">{s.n}</div>
              <div>
                <div className="text-sm font-medium">{s.t}</div>
                <div className="mt-0.5 text-xs text-muted">{s.d}</div>
                {s.extra}
              </div>
            </div>
          ))}
        </div>
        <div className="mt-4 flex items-center gap-2 rounded-lg bg-black/30 px-3 py-2 font-mono text-[11px] text-zinc-400">
          <Terminal className="h-3.5 w-3.5" /> Alternativa headless: <span className="text-cyan-300">adc-agent pair {API_URL}</span>
        </div>
      </Card>

      {!data ? (
        <Loading />
      ) : data.length === 0 ? (
        <Empty icon={<Monitor className="h-7 w-7" />} title="Nenhum computador pareado" />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {data.map((d) => (
            <Card key={d.id} className={d.status === 'REVOKED' ? 'opacity-50' : ''}>
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-white/5">
                  <Laptop className="h-5 w-5 text-cyan-300" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 font-medium">
                    {d.name}
                    <Badge tone={d.status === 'ONLINE' ? (d.paused ? 'warn' : 'ok') : d.status === 'REVOKED' ? 'bad' : 'neutral'}>
                      <Dot tone={d.status === 'ONLINE' ? (d.paused ? 'warn' : 'ok') : 'neutral'} pulse={d.status === 'ONLINE' && !d.paused} />
                      {d.status === 'ONLINE' ? (d.paused ? 'Pausado' : 'Online') : d.status === 'REVOKED' ? 'Revogado' : 'Offline'}
                    </Badge>
                  </div>
                  <div className="mt-0.5 text-xs text-muted">{d.operatingSystem}</div>
                  <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted">
                    <span>Desktop Agent v{d.desktopAgentVersion}</span>
                    <span>Último contato: {timeAgo(d.lastSeenAt)}</span>
                    <span>{d.projectCount} projeto(s)</span>
                    <span>Token expira: {dateTime(d.tokenExpiresAt)}</span>
                  </div>
                </div>
              </div>
              {d.agents.length > 0 && (
                <div className="mt-4 space-y-2 border-t border-line pt-4">
                  {d.agents.map((a) => (
                    <div key={a.agentType} className="flex items-center gap-2 text-sm">
                      <AgentAvatar agent={a.agentType} size={22} />
                      <span className="flex-1">
                        {a.label} {a.version && <span className="text-xs text-muted">v{a.version}</span>}
                      </span>
                      <AgentStateBadge state={a.state} />
                    </div>
                  ))}
                </div>
              )}
              {d.status !== 'REVOKED' && (
                <div className="mt-4 flex justify-end">
                  <Button
                    size="sm"
                    variant="danger"
                    icon={<ShieldOff className="h-3.5 w-3.5" />}
                    onClick={async () => {
                      if (!confirm(`Revogar "${d.name}"? O token será invalidado imediatamente e tarefas em andamento serão canceladas.`)) return;
                      await api(`/devices/${d.id}`, { method: 'DELETE' });
                      void mutate();
                    }}
                  >
                    Revogar dispositivo
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

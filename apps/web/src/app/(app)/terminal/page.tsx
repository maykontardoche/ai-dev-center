'use client';

import { Plus, Power, SquareTerminal } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { SHELL_PROFILE_LABELS, type ShellProfile } from '@adc/contracts';
import { Button, Card, cn, Dot, Empty, ErrorBox, Label, PageHeader, Select } from '@/components/ui';
import { api, fetcher } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { useMe, useProjects, useReadiness } from '@/lib/hooks';

const XtermView = dynamic(() => import('@/components/xterm-view').then((m) => m.XtermView), { ssr: false });

interface Session {
  id: string;
  shell: ShellProfile;
  status: 'STARTING' | 'ACTIVE' | 'CLOSED' | 'FAILED';
  startedAt: string;
  endedAt: string | null;
  project: { id: string; name: string };
  device: { id: string; name: string };
}

const SHELLS: ShellProfile[] = ['powershell', 'pwsh', 'cmd', 'git-bash', 'bash', 'zsh'];
const AGENT_SHELLS: ShellProfile[] = ['claude-code', 'codex', 'cursor'];

export default function TerminalPage() {
  const { data: me } = useMe();
  const { data: projects } = useProjects();
  const { data: readiness } = useReadiness();
  const { data: sessions, mutate } = useSWR<Session[]>('/sessions', fetcher);
  const [projectId, setProjectId] = useState('');
  const [shell, setShell] = useState<ShellProfile>('powershell');
  const [active, setActive] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const onlineProjects = (projects ?? []).filter((p) => p.device.online);
  useEffect(() => {
    if (!projectId && onlineProjects.length) setProjectId(onlineProjects[0].id);
  }, [onlineProjects, projectId]);
  const live = (sessions ?? []).filter((s) => s.status === 'ACTIVE' || s.status === 'STARTING');
  useEffect(() => {
    if (!active && live.length) setActive(live[0].id);
  }, [live, active]);

  const open = async () => {
    const project = onlineProjects.find((p) => p.id === projectId);
    if (!project) return;
    setOpening(true);
    setError(null);
    try {
      const s = await api<{ id: string }>('/sessions', { method: 'POST', body: { deviceId: project.device.id, projectId, shell, cols: 120, rows: 32 } });
      await mutate();
      setActive(s.id);
    } catch (e) {
      setError(e);
    } finally {
      setOpening(false);
    }
  };

  const stop = async (id: string) => {
    await api(`/sessions/${id}/stop`, { method: 'POST' }).catch(() => undefined);
    if (active === id) setActive(null);
    void mutate();
  };

  if (me && !me.policy.allowRemoteTerminal) {
    return (
      <>
        <PageHeader title="Terminal" />
        <Empty icon={<SquareTerminal className="h-7 w-7" />} title="Terminal remoto desabilitado pela política da empresa" />
      </>
    );
  }

  return (
    <>
      <PageHeader eyebrow="Sessões locais" title="Terminal" description="Terminais reais (node-pty) rodando no seu computador, dentro das pastas autorizadas. A saída não é armazenada no servidor. Fechar esta página não encerra o processo." />
      <div className="grid gap-6 xl:grid-cols-[300px_1fr]">
        <div className="space-y-4">
          <Card title="Nova sessão">
            <div className="space-y-3">
              <div>
                <Label>Projeto</Label>
                <Select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  {onlineProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {p.device.name}
                    </option>
                  ))}
                </Select>
                {onlineProjects.length === 0 && <div className="mt-1 text-xs text-muted">Nenhum projeto com computador online.</div>}
              </div>
              <div>
                <Label>Perfil</Label>
                <Select value={shell} onChange={(e) => setShell(e.target.value as ShellProfile)}>
                  <optgroup label="Shells">
                    {SHELLS.map((s) => (
                      <option key={s} value={s}>
                        {SHELL_PROFILE_LABELS[s]}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Agentes (sessão interativa)">
                    {AGENT_SHELLS.map((s) => (
                      <option key={s} value={s} disabled={!readiness?.usableAgents.includes(s as never)}>
                        {SHELL_PROFILE_LABELS[s]}
                      </option>
                    ))}
                  </optgroup>
                </Select>
              </div>
              <ErrorBox error={error} />
              <Button variant="primary" className="w-full" icon={<Plus className="h-4 w-4" />} loading={opening} disabled={!projectId} onClick={open}>
                Abrir terminal
              </Button>
            </div>
          </Card>
          <Card title="Sessões">
            {(sessions ?? []).length === 0 ? (
              <div className="text-xs text-muted">Nenhuma sessão.</div>
            ) : (
              <div className="-mx-2 space-y-1">
                {(sessions ?? []).slice(0, 15).map((s) => {
                  const isLive = s.status === 'ACTIVE' || s.status === 'STARTING';
                  return (
                    <div key={s.id} className={cn('flex items-center gap-2 rounded-lg px-2 py-2 text-xs', active === s.id && 'bg-white/[0.06]', isLive && 'cursor-pointer hover:bg-white/[0.04]')} onClick={() => isLive && setActive(s.id)}>
                      <Dot tone={isLive ? 'ok' : 'neutral'} pulse={isLive} />
                      <div className="min-w-0 flex-1">
                        <div className={cn('truncate', !isLive && 'text-muted')}>{SHELL_PROFILE_LABELS[s.shell]}</div>
                        <div className="truncate text-[10px] text-muted">
                          {s.project.name} · {timeAgo(s.startedAt)}
                        </div>
                      </div>
                      {isLive && (
                        <button
                          title="Encerrar"
                          onClick={(e) => {
                            e.stopPropagation();
                            void stop(s.id);
                          }}
                          className="text-muted hover:text-red-300"
                        >
                          <Power className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
        <div className="glass flex h-[640px] flex-col overflow-hidden rounded-2xl">
          <div className="flex items-center gap-2 border-b border-line bg-black/30 px-4 py-2 text-xs text-muted">
            <span className="h-2.5 w-2.5 rounded-full bg-red-400/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/70" />
            <span className="ml-2">{active ? `${SHELL_PROFILE_LABELS[(sessions ?? []).find((s) => s.id === active)?.shell ?? 'powershell']} · ${(sessions ?? []).find((s) => s.id === active)?.project.name}` : 'Nenhuma sessão selecionada'}</span>
          </div>
          <div className="flex-1 bg-[#05060a] p-2">
            {active ? (
              <XtermView key={active} sessionId={active} onClosed={() => void mutate()} />
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-zinc-600">
                <SquareTerminal className="mr-2 h-5 w-5" /> Abra uma sessão para começar
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

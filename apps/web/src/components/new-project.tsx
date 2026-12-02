'use client';

import { Check, FolderInput, FolderPlus, GitBranch, Laptop, Plus, Sparkles, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { PROJECT_TEMPLATE_LABELS, type ProjectTemplate, type WorkspaceListing } from '@adc/contracts';
import { api, fetcher } from '@/lib/api';
import { useDevices } from '@/lib/hooks';
import { Badge, Button, cn, ErrorBox, Input, Label, Loading, Select, Textarea, Toggle } from './ui';

const TEMPLATE_ICONS: Record<ProjectTemplate, string> = { empty: '📄', node: '🟩', python: '🐍', web: '🌐' };

/** Criação/importação de projetos pelo navegador — o Desktop Agent cria a pasta no seu computador. */
export function NewProjectDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const { data: devices } = useDevices();
  const online = (devices ?? []).filter((d) => d.status === 'ONLINE');
  const [deviceId, setDeviceId] = useState('');
  const [tab, setTab] = useState<'create' | 'import'>('create');
  const [rootId, setRootId] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [template, setTemplate] = useState<ProjectTemplate>('node');
  const [gitInit, setGitInit] = useState(true);
  const [folder, setFolder] = useState('');
  const [newRoot, setNewRoot] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [created, setCreated] = useState<{ projectId: string; name: string } | null>(null);

  useEffect(() => {
    if (!deviceId && online.length) setDeviceId(online[0].id);
  }, [online, deviceId]);
  const { data: ws, mutate, isLoading, error: wsError } = useSWR<WorkspaceListing>(open && deviceId ? `/devices/${deviceId}/workspace` : null, fetcher);
  useEffect(() => {
    if (ws?.roots.length && !ws.roots.some((r) => r.id === rootId)) setRootId(ws.roots[0].id);
  }, [ws, rootId]);

  if (!open) return null;
  const root = ws?.roots.find((r) => r.id === rootId);

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  const addRoot = (path?: string) =>
    run('root', async () => {
      const r = await api<{ id: string }>(`/devices/${deviceId}/workspace/roots`, { method: 'POST', body: path ? { path } : {} });
      setNewRoot('');
      await mutate();
      setRootId(r.id);
    });

  const create = () =>
    run('create', async () => {
      const r = await api<{ projectId: string; name: string }>(`/devices/${deviceId}/workspace/projects`, { method: 'POST', body: { rootId, name, template, gitInit, description: description || undefined } });
      setCreated(r);
      onCreated();
    });

  const importFolder = () =>
    run('import', async () => {
      const r = await api<{ projectId: string; name: string }>(`/devices/${deviceId}/workspace/import`, { method: 'POST', body: { rootId, folder } });
      setCreated(r);
      onCreated();
    });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="glass max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-panel shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <div>
            <div className="font-semibold">Novo projeto</div>
            <div className="text-xs text-muted">A pasta é criada no seu computador pelo Desktop Agent — os arquivos nunca passam pelo servidor.</div>
          </div>
          <button onClick={onClose} className="text-muted hover:text-fg">
            <X className="h-5 w-5" />
          </button>
        </div>

        {created ? (
          <div className="p-8 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15">
              <Check className="h-7 w-7 text-emerald-300" />
            </div>
            <div className="mt-4 text-lg font-semibold">{created.name} está pronto!</div>
            <p className="mt-1 text-sm text-muted">Agora descreva o que você quer construir e deixe o orquestrador comandar a equipe de IAs.</p>
            <div className="mt-6 flex justify-center gap-2">
              <Button onClick={onClose}>Fechar</Button>
              <Link href={`/nexus?project=${created.projectId}`}>
                <Button variant="primary" icon={<Sparkles className="h-4 w-4" />}>
                  Lançar missão neste projeto
                </Button>
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-5 p-6">
            {online.length === 0 ? (
              <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-4 text-sm text-amber-200">Nenhum computador online. Abra o Desktop Agent para criar projetos.</div>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label>Computador</Label>
                    <Select value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
                      {online.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label>Pasta de trabalho</Label>
                    {isLoading ? (
                      <Loading />
                    ) : (
                      <Select value={rootId} onChange={(e) => setRootId(e.target.value)} disabled={!ws?.roots.length}>
                        {!ws?.roots.length && <option>Nenhuma pasta autorizada</option>}
                        {ws?.roots.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.pathDisplay}
                          </option>
                        ))}
                      </Select>
                    )}
                  </div>
                </div>
                {wsError && <ErrorBox error={wsError} />}

                <div className="rounded-xl border border-line bg-black/20 p-3">
                  <div className="mb-2 flex items-center gap-2 text-xs text-muted">
                    <Laptop className="h-3.5 w-3.5" /> Autorizar outra pasta de trabalho (você confirma na janela que abrir no computador)
                  </div>
                  <div className="flex gap-2">
                    <Input value={newRoot} onChange={(e) => setNewRoot(e.target.value)} placeholder="Ex.: D:\Projetos" className="flex-1" />
                    <Button disabled={!newRoot.trim()} loading={busy === 'root' && Boolean(newRoot)} onClick={() => addRoot(newRoot.trim())} icon={<Plus className="h-4 w-4" />}>
                      Autorizar
                    </Button>
                    <Button variant="ghost" loading={busy === 'root' && !newRoot} onClick={() => addRoot()}>
                      Escolher no computador
                    </Button>
                  </div>
                </div>

                {root && (
                  <>
                    <div className="flex gap-1 rounded-xl border border-line bg-white/[0.02] p-1">
                      {(
                        [
                          ['create', 'Criar projeto novo', FolderPlus],
                          ['import', 'Importar pasta existente', FolderInput],
                        ] as const
                      ).map(([k, l, Icon]) => (
                        <button key={k} onClick={() => setTab(k)} className={cn('flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-1.5 text-sm transition', tab === k ? 'bg-white/[0.08] text-fg' : 'text-muted')}>
                          <Icon className="h-4 w-4" /> {l}
                        </button>
                      ))}
                    </div>

                    {tab === 'create' ? (
                      <div className="space-y-4">
                        <div>
                          <Label hint={`(será criado em ${root.pathDisplay})`}>Nome do projeto</Label>
                          <Input value={name} onChange={(e) => setName(e.target.value.replace(/\s+/g, '-'))} placeholder="minha-api-de-pedidos" />
                        </div>
                        <div>
                          <Label>Modelo inicial</Label>
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            {(Object.keys(PROJECT_TEMPLATE_LABELS) as ProjectTemplate[]).map((t) => (
                              <button
                                key={t}
                                onClick={() => setTemplate(t)}
                                className={cn('rounded-xl border p-3 text-left text-xs transition', template === t ? 'border-violet-400/50 bg-violet-500/10' : 'border-line bg-white/[0.02] hover:bg-white/[0.04]')}
                              >
                                <div className="text-lg">{TEMPLATE_ICONS[t]}</div>
                                <div className="mt-1 leading-snug">{PROJECT_TEMPLATE_LABELS[t]}</div>
                              </button>
                            ))}
                          </div>
                        </div>
                        <div>
                          <Label hint="(opcional — vai para o README)">Descrição</Label>
                          <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="API de pedidos com autenticação e relatórios" />
                        </div>
                        <Toggle checked={gitInit} onChange={setGitInit} label={<span className="flex items-center gap-1.5"><GitBranch className="h-3.5 w-3.5" /> Inicializar repositório Git</span>} description="Recomendado: permite que cada missão trabalhe em uma branch isolada." />
                        <ErrorBox error={error} />
                        <div className="flex justify-end">
                          <Button variant="primary" disabled={!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(name)} loading={busy === 'create'} onClick={create} icon={<FolderPlus className="h-4 w-4" />}>
                            Criar projeto
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="max-h-64 space-y-1 overflow-y-auto">
                          {root.entries.length === 0 && <div className="text-sm text-muted">Nenhuma subpasta encontrada.</div>}
                          {root.entries.map((e) => (
                            <button
                              key={e.name}
                              disabled={e.authorized}
                              onClick={() => setFolder(e.name)}
                              className={cn('flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm', folder === e.name ? 'border-violet-400/50 bg-violet-500/10' : 'border-line', e.authorized && 'opacity-50')}
                            >
                              📁 <span className="flex-1">{e.name}</span>
                              {e.isGitRepo && <Badge tone="info">git</Badge>}
                              {e.authorized && <Badge tone="ok">já cadastrado</Badge>}
                            </button>
                          ))}
                        </div>
                        <ErrorBox error={error} />
                        <div className="flex justify-end">
                          <Button variant="primary" disabled={!folder} loading={busy === 'import'} onClick={importFolder} icon={<FolderInput className="h-4 w-4" />}>
                            Importar {folder}
                          </Button>
                        </div>
                      </div>
                    )}
                  </>
                )}
                {!root && !isLoading && !wsError && <ErrorBox error={error} />}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

'use client';

import { Crown, Plus, Trash2, Users } from 'lucide-react';
import { AGENT_LABELS, type AgentType, MODEL_SUGGESTIONS, TEAM_ROLE_KEYS, TEAM_ROLES, type TeamRole } from '@adc/contracts';
import type { AgentView } from '@/lib/hooks';
import { AgentAvatar } from './status';
import { cn, Input, Label, Select } from './ui';

export interface DraftMember {
  key: string;
  agent: AgentType;
  model: string;
  role: TeamRole;
  customRole: string;
  focus: string;
}

export interface DraftOrchestrator {
  agent: AgentType | '';
  model: string;
}

let seq = 0;
export const newKey = () => `k${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Equipes prontas: as funções são distribuídas entre as IAs disponíveis (em rodízio). */
export const TEAM_PRESETS: Array<{ id: string; label: string; roles: TeamRole[] }> = [
  { id: 'web', label: 'Squad web', roles: ['frontend', 'backend', 'qa', 'reviewer'] },
  { id: 'product', label: 'Produto completo', roles: ['frontend', 'backend', 'uiux', 'data', 'security', 'qa'] },
  { id: 'secure', label: 'Foco em segurança', roles: ['backend', 'security', 'qa'] },
  { id: 'data', label: 'Dados', roles: ['data', 'backend', 'qa'] },
  { id: 'solo', label: 'Um por IA (full-stack)', roles: [] },
];

export function presetTeam(presetId: string, usable: AgentType[], writers: AgentType[]): DraftMember[] {
  const preset = TEAM_PRESETS.find((p) => p.id === presetId);
  if (!preset || preset.roles.length === 0) return usable.map((agent) => ({ key: newKey(), agent, model: '', role: 'fullstack', customRole: '', focus: '' }));
  const readers = usable;
  return preset.roles.map((role, i) => {
    // Funções que editam código vão para quem escreve; revisão/segurança podem ir para quem só lê.
    const pool = role === 'reviewer' ? readers : writers.length ? writers : usable;
    const agent = pool[i % pool.length];
    return { key: newKey(), agent, model: '', role, customRole: '', focus: '' };
  });
}

function ModelInput({ agent, value, onChange, id }: { agent: AgentType; value: string; onChange: (v: string) => void; id: string }) {
  return (
    <>
      <Input list={`models-${id}`} value={value} onChange={(e) => onChange(e.target.value.replace(/\s+/g, ''))} placeholder="padrão da ferramenta" className="font-mono text-xs" />
      <datalist id={`models-${id}`}>
        {MODEL_SUGGESTIONS[agent].map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
      </datalist>
    </>
  );
}

function capsNote(v: AgentView | undefined): string | null {
  if (!v) return null;
  if (!v.capabilities.readOnlyMode) return 'só tarefas de escrita';
  if (!v.capabilities.workspaceWrite) return 'só análise/revisão';
  return null;
}

/** Monta a equipe: IA + modelo + função de cada membro, e o orquestrador. */
export function TeamBuilder({
  usable,
  views,
  orchestrator,
  setOrchestrator,
  team,
  setTeam,
}: {
  usable: AgentType[];
  views: AgentView[];
  orchestrator: DraftOrchestrator;
  setOrchestrator: (o: DraftOrchestrator) => void;
  team: DraftMember[];
  setTeam: (t: DraftMember[]) => void;
}) {
  const view = (a: AgentType) => views.find((v) => v.agentType === a && v.usable);
  const leaders = usable.filter((a) => view(a)?.capabilities.readOnlyMode);
  const writers = usable.filter((a) => view(a)?.capabilities.workspaceWrite);
  const update = (key: string, patch: Partial<DraftMember>) => setTeam(team.map((m) => (m.key === key ? { ...m, ...patch } : m)));

  return (
    <div className="space-y-4 rounded-xl border border-violet-400/20 bg-violet-500/[0.04] p-4">
      {/* Orquestrador */}
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr]">
        <div>
          <Label>
            <Crown className="mr-1 inline h-3 w-3 text-amber-300" /> Quem comanda (orquestrador)
          </Label>
          <Select value={orchestrator.agent} onChange={(e) => setOrchestrator({ agent: e.target.value as AgentType, model: '' })}>
            {leaders.length === 0 && <option value="">Nenhuma IA pode orquestrar</option>}
            {leaders.map((a) => (
              <option key={a} value={a}>
                {AGENT_LABELS[a]}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label hint="(ex.: opus)">Modelo do orquestrador</Label>
          {orchestrator.agent ? <ModelInput id="orch" agent={orchestrator.agent} value={orchestrator.model} onChange={(model) => setOrchestrator({ ...orchestrator, model })} /> : <Input disabled />}
        </div>
      </div>
      <div className="-mt-2 text-[11px] text-muted">O orquestrador lê o projeto, divide o trabalho por função, coloca todos para trabalhar em paralelo e confere o resultado. Ele nunca edita arquivos.</div>

      {/* Equipe */}
      <div>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Label>
            <Users className="mr-1 inline h-3 w-3" /> Equipe ({team.length}/8)
          </Label>
          <div className="ml-auto flex flex-wrap gap-1">
            {TEAM_PRESETS.map((p) => (
              <button
                key={p.id}
                onClick={() => setTeam(presetTeam(p.id, usable, writers))}
                className="rounded-full border border-line bg-white/[0.02] px-2 py-0.5 text-[11px] text-muted hover:border-violet-400/40 hover:text-fg"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          {team.map((m, i) => {
            const note = capsNote(view(m.agent));
            return (
              <div key={m.key} className="grid items-start gap-2 rounded-lg border border-line bg-black/20 p-2.5 md:grid-cols-[auto_150px_1fr_1fr_auto]">
                <div className="flex h-9 items-center gap-2">
                  <span className="w-5 text-center text-[11px] font-semibold text-muted">#{i + 1}</span>
                  <AgentAvatar agent={m.agent} size={26} />
                </div>
                <div>
                  <Select value={m.role} onChange={(e) => update(m.key, { role: e.target.value as TeamRole })} className="text-xs">
                    {TEAM_ROLE_KEYS.map((r) => (
                      <option key={r} value={r}>
                        {TEAM_ROLES[r].emoji} {TEAM_ROLES[r].label}
                      </option>
                    ))}
                  </Select>
                  {m.role === 'custom' && <Input className="mt-1 text-xs" value={m.customRole} maxLength={60} onChange={(e) => update(m.key, { customRole: e.target.value })} placeholder="Ex.: Pagamentos" />}
                </div>
                <div>
                  <Select value={m.agent} onChange={(e) => update(m.key, { agent: e.target.value as AgentType, model: '' })} className="text-xs">
                    {usable.map((a) => (
                      <option key={a} value={a}>
                        {AGENT_LABELS[a]}
                      </option>
                    ))}
                  </Select>
                  {note && <div className="mt-1 text-[10px] text-amber-300/80">{note}</div>}
                </div>
                <div>
                  <ModelInput id={m.key} agent={m.agent} value={m.model} onChange={(model) => update(m.key, { model })} />
                  <Input className="mt-1 text-xs" value={m.focus} maxLength={200} onChange={(e) => update(m.key, { focus: e.target.value })} placeholder="Foco opcional (ex.: React + Tailwind)" />
                </div>
                <button title="Remover" disabled={team.length <= 1} onClick={() => setTeam(team.filter((x) => x.key !== m.key))} className={cn('flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-red-500/10 hover:text-red-300', team.length <= 1 && 'opacity-30')}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            );
          })}
        </div>
        <button
          disabled={team.length >= 8 || usable.length === 0}
          onClick={() => setTeam([...team, { key: newKey(), agent: writers[0] ?? usable[0], model: '', role: 'fullstack', customRole: '', focus: '' }])}
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-line py-2 text-xs text-muted hover:border-violet-400/40 hover:text-fg disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" /> Adicionar membro
        </button>
        <div className="mt-2 text-[11px] text-muted">
          A mesma IA pode aparecer várias vezes com modelos e funções diferentes. Cada membro usa a <b>sua própria</b> conta/assinatura da ferramenta, no seu computador — nada é compartilhado com outras pessoas.
        </div>
      </div>
    </div>
  );
}

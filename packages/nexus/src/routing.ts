import {
  AGENT_LABELS,
  type AgentCapabilities,
  type AgentType,
  type PermissionLevel,
  type TaskKind,
  WRITE_TASK_KINDS,
} from '@adc/contracts';

export interface AgentAvailability {
  agent: AgentType;
  usable: boolean;
  capabilities: AgentCapabilities;
  busy: boolean;
  /** Motivo de indisponibilidade, quando não utilizável. */
  unavailableReason?: string;
}

export interface RoutingContext {
  agents: AgentAvailability[];
  /** Preferência da missão: agente específico, padrão do usuário ou seleção automática. */
  preference: AgentType | 'auto' | 'default';
  userDefault: AgentType | null;
  /** Seleção automática só ocorre quando o usuário a habilitou (spec 2). */
  autoSelectEnabled: boolean;
  /** Interseção entre política da organização e configuração do projeto. */
  allowed: AgentType[];
  /** Usuário optou explicitamente por revisão com um segundo agente. */
  reviewWithSecondAgent?: boolean;
}

export type RouteResult = { ok: true; agent: AgentType; reason: string } | { ok: false; reason: string };

export function permissionForKind(kind: TaskKind): PermissionLevel {
  return WRITE_TASK_KINDS.includes(kind) ? 'workspace-write' : 'read-only';
}

export function supportsKind(caps: AgentCapabilities, kind: TaskKind, needsStructured = false): boolean {
  if (!caps.headlessExecution) return false;
  if (needsStructured && !caps.structuredOutput) return false;
  return permissionForKind(kind) === 'read-only' ? caps.readOnlyMode : caps.workspaceWrite;
}

function describeMissing(a: AgentAvailability | undefined, agent: AgentType, kind: TaskKind, allowed: AgentType[]): string {
  const label = AGENT_LABELS[agent];
  if (!allowed.includes(agent)) return `${label} não é permitido pela política da empresa ou do projeto.`;
  if (!a) return `${label} não foi detectado no dispositivo.`;
  if (!a.usable) return `${label} não está utilizável: ${a.unavailableReason ?? 'instale e autentique a ferramenta.'}`;
  const perm = permissionForKind(kind);
  return `${label} não suporta ${perm === 'read-only' ? 'execução somente leitura garantida' : 'escrita automatizada no projeto'}, necessária para esta etapa.`;
}

function score(a: AgentAvailability, kind: TaskKind, ctx: RoutingContext, avoid?: AgentType, structured?: boolean): number {
  let s = 0;
  if (a.agent === ctx.userDefault) s += 3;
  if (!a.busy) s += 2;
  if (avoid && a.agent !== avoid) s += 5;
  if (kind === 'REVIEW' && a.capabilities.codeReview) s += 1;
  if (structured && a.capabilities.structuredOutput) s += 2;
  return s;
}

/**
 * Escolhe o agente de uma etapa. Nunca retorna agente indisponível, não autorizado ou
 * sem a capacidade exigida (spec 2, 8 — Distribuição de tarefas).
 */
export function routeStep(
  step: { kind: TaskKind; pinnedAgent?: AgentType | null; needsStructuredOutput?: boolean },
  ctx: RoutingContext,
  opts: { avoid?: AgentType } = {},
): RouteResult {
  const structured = Boolean(step.needsStructuredOutput);
  const byType = new Map(ctx.agents.map((a) => [a.agent, a]));
  const candidates = ctx.agents.filter(
    (a) => a.usable && ctx.allowed.includes(a.agent) && supportsKind(a.capabilities, step.kind, structured),
  );

  if (candidates.length === 0) {
    const usable = ctx.agents.filter((a) => a.usable && ctx.allowed.includes(a.agent));
    if (usable.length === 0) {
      return {
        ok: false,
        reason:
          'Nenhum agente utilizável neste dispositivo. Instale e autentique pelo menos um entre Claude Code, Codex ou Cursor CLI pelo fluxo oficial da ferramenta.',
      };
    }
    return {
      ok: false,
      reason: `Nenhum agente disponível suporta esta etapa (${step.kind}). ${usable.map((a) => describeMissing(a, a.agent, step.kind, ctx.allowed)).join(' ')}`,
    };
  }

  const pick = (agent: AgentType, reason: string): RouteResult => {
    const found = candidates.find((c) => c.agent === agent);
    return found ? { ok: true, agent, reason } : { ok: false, reason: describeMissing(byType.get(agent), agent, step.kind, ctx.allowed) };
  };

  if (step.pinnedAgent) return pick(step.pinnedAgent, 'Agente escolhido manualmente para esta etapa.');

  const canAuto = ctx.autoSelectEnabled || ctx.preference === 'auto';
  const bestOf = (avoid?: AgentType) =>
    [...candidates].sort((a, b) => score(b, step.kind, ctx, avoid, structured) - score(a, step.kind, ctx, avoid, structured))[0];

  // Revisão por um segundo agente, quando o usuário optou por isso.
  if (step.kind === 'REVIEW' && opts.avoid && (ctx.reviewWithSecondAgent || canAuto)) {
    const other = candidates.filter((c) => c.agent !== opts.avoid);
    if (other.length > 0) {
      const best = [...other].sort((a, b) => score(b, step.kind, ctx) - score(a, step.kind, ctx))[0];
      return { ok: true, agent: best.agent, reason: `Revisão independente por um segundo agente (${AGENT_LABELS[best.agent]}).` };
    }
  }

  if (ctx.preference !== 'auto' && ctx.preference !== 'default') {
    const direct = pick(ctx.preference, 'Agente selecionado para a missão.');
    if (direct.ok || !ctx.autoSelectEnabled) return direct;
    const best = bestOf();
    return { ok: true, agent: best.agent, reason: `${direct.reason} Seleção automática escolheu ${AGENT_LABELS[best.agent]}.` };
  }

  if (ctx.preference === 'default') {
    if (ctx.userDefault) {
      const direct = pick(ctx.userDefault, 'Agente padrão do usuário.');
      if (direct.ok || !ctx.autoSelectEnabled) return direct;
      const best = bestOf();
      return { ok: true, agent: best.agent, reason: `${direct.reason} Seleção automática escolheu ${AGENT_LABELS[best.agent]}.` };
    }
    if (!ctx.autoSelectEnabled) {
      if (candidates.length === 1) return { ok: true, agent: candidates[0].agent, reason: 'Único agente compatível disponível.' };
      return { ok: false, reason: 'Defina um agente padrão nas configurações ou habilite a seleção automática do NEXUS.' };
    }
  }

  if (!canAuto) return { ok: false, reason: 'A seleção automática de agentes está desabilitada nas suas configurações.' };
  const best = bestOf(opts.avoid);
  return { ok: true, agent: best.agent, reason: `Seleção automática do NEXUS (${AGENT_LABELS[best.agent]}).` };
}

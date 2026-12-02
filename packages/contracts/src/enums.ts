import { z } from 'zod';

export const AGENT_TYPES = ['claude-code', 'codex', 'copilot', 'gemini', 'cursor'] as const;
export const AgentTypeSchema = z.enum(AGENT_TYPES);
export type AgentType = z.infer<typeof AgentTypeSchema>;

/** Agentes que existiam antes da política registrar `knownAgents` (novos agentes entram liberados). */
export const LEGACY_AGENTS: readonly AgentType[] = ['claude-code', 'codex', 'cursor'];

/** Lista de permitidos + agentes que o administrador ainda não avaliou (surgiram depois). */
export function withNewAgents(allowed: readonly AgentType[], known?: readonly AgentType[] | null): AgentType[] {
  const k = known && known.length ? known : LEGACY_AGENTS;
  return [...new Set([...allowed, ...AGENT_TYPES.filter((a) => !k.includes(a))])];
}

export const AGENT_LABELS: Record<AgentType, string> = {
  'claude-code': 'Claude Code',
  codex: 'OpenAI Codex',
  copilot: 'GitHub Copilot',
  gemini: 'Gemini CLI',
  cursor: 'Cursor',
};

export const RoleSchema = z.enum(['ADMIN', 'DEVELOPER', 'AUDITOR']);
export type Role = z.infer<typeof RoleSchema>;

export const UserStatusSchema = z.enum(['ACTIVE', 'BLOCKED']);
export type UserStatus = z.infer<typeof UserStatusSchema>;

export const DeviceStatusSchema = z.enum(['ONLINE', 'OFFLINE', 'REVOKED']);
export type DeviceStatus = z.infer<typeof DeviceStatusSchema>;

export const InstallStatusSchema = z.enum(['NOT_INSTALLED', 'INSTALLED', 'OUTDATED']);
export type InstallStatus = z.infer<typeof InstallStatusSchema>;

export const AuthStatusSchema = z.enum(['UNKNOWN', 'PENDING', 'AUTHENTICATED', 'NOT_SUPPORTED']);
export type AuthStatus = z.infer<typeof AuthStatusSchema>;

/** Os 10 estados de agente definidos na especificação (seção 6.5). */
export const AgentStateSchema = z.enum([
  'NOT_INSTALLED',
  'INSTALLED',
  'OUTDATED',
  'AUTH_PENDING',
  'AUTHENTICATED',
  'AVAILABLE',
  'RUNNING',
  'BUSY',
  'ERROR',
  'DISCONNECTED',
]);
export type AgentState = z.infer<typeof AgentStateSchema>;

export const AGENT_STATE_LABELS: Record<AgentState, string> = {
  NOT_INSTALLED: 'Não instalado',
  INSTALLED: 'Instalado',
  OUTDATED: 'Versão desatualizada',
  AUTH_PENDING: 'Autenticação pendente',
  AUTHENTICATED: 'Autenticado',
  AVAILABLE: 'Disponível',
  RUNNING: 'Executando',
  BUSY: 'Ocupado',
  ERROR: 'Erro',
  DISCONNECTED: 'Desconectado',
};

export const ExecutionModeSchema = z.enum(['SUPERVISED', 'HYBRID', 'AUTONOMOUS']);
export type ExecutionMode = z.infer<typeof ExecutionModeSchema>;

export const EXECUTION_MODE_LABELS: Record<ExecutionMode, string> = {
  SUPERVISED: 'Supervisionado',
  HYBRID: 'Híbrido',
  AUTONOMOUS: 'Autônomo',
};

export const MissionStatusSchema = z.enum([
  'PLANNING',
  'AWAITING_PLAN_APPROVAL',
  'RUNNING',
  'AWAITING_APPROVAL',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
]);
export type MissionStatus = z.infer<typeof MissionStatusSchema>;

export const MISSION_STATUS_LABELS: Record<MissionStatus, string> = {
  PLANNING: 'Planejando',
  AWAITING_PLAN_APPROVAL: 'Plano aguardando aprovação',
  RUNNING: 'Em execução',
  AWAITING_APPROVAL: 'Aguardando aprovação',
  COMPLETED: 'Concluída',
  FAILED: 'Falhou',
  CANCELLED: 'Cancelada',
};

/** Estados de tarefa definidos na especificação (seção 10). */
export const TaskStatusSchema = z.enum([
  'BACKLOG',
  'PLANNED',
  'AWAITING_APPROVAL',
  'QUEUED',
  'RUNNING',
  'IN_REVIEW',
  'TESTING',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  BACKLOG: 'Backlog',
  PLANNED: 'Planejada',
  AWAITING_APPROVAL: 'Aguardando aprovação',
  QUEUED: 'Na fila',
  RUNNING: 'Em execução',
  IN_REVIEW: 'Em revisão',
  TESTING: 'Testando',
  COMPLETED: 'Concluída',
  FAILED: 'Falhou',
  CANCELLED: 'Cancelada',
};

export const TERMINAL_TASK_STATUSES: readonly TaskStatus[] = ['COMPLETED', 'FAILED', 'CANCELLED'];
export const ACTIVE_TASK_STATUSES: readonly TaskStatus[] = ['QUEUED', 'RUNNING', 'IN_REVIEW', 'TESTING'];

export const TaskKindSchema = z.enum(['PLAN', 'ANALYZE', 'IMPLEMENT', 'TEST', 'REVIEW', 'DOCUMENT']);
export type TaskKind = z.infer<typeof TaskKindSchema>;

export const TASK_KIND_LABELS: Record<TaskKind, string> = {
  PLAN: 'Planejamento',
  ANALYZE: 'Análise',
  IMPLEMENT: 'Implementação',
  TEST: 'Testes',
  REVIEW: 'Revisão',
  DOCUMENT: 'Documentação',
};

/** Tipos de tarefa que alteram arquivos do projeto. */
export const WRITE_TASK_KINDS: readonly TaskKind[] = ['IMPLEMENT', 'TEST', 'DOCUMENT'];

export const RiskLevelSchema = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const ApprovalStatusSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED']);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;

export const ApprovalActionSchema = z.enum(['PLAN', 'TASK_EXECUTION', 'CRITICAL_OPERATION']);
export type ApprovalAction = z.infer<typeof ApprovalActionSchema>;

export const SessionStatusSchema = z.enum(['STARTING', 'ACTIVE', 'CLOSED', 'FAILED']);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

export const ShellProfileSchema = z.enum(['powershell', 'pwsh', 'cmd', 'git-bash', 'bash', 'zsh', 'claude-code', 'codex', 'copilot', 'gemini', 'cursor']);
export type ShellProfile = z.infer<typeof ShellProfileSchema>;

export const SHELL_PROFILE_LABELS: Record<ShellProfile, string> = {
  powershell: 'Windows PowerShell',
  pwsh: 'PowerShell 7',
  cmd: 'Prompt de Comando',
  'git-bash': 'Git Bash',
  bash: 'Bash',
  zsh: 'Zsh',
  'claude-code': 'Claude Code (interativo)',
  codex: 'Codex (interativo)',
  copilot: 'GitHub Copilot (interativo)',
  gemini: 'Gemini CLI (interativo)',
  cursor: 'Cursor Agent (interativo)',
};

/**
 * - orchestrator: uma IA (ex.: Claude Code) comanda a missão em rodadas, delegando para os demais agentes.
 * - local-agent: uma IA gera um plano fixo no início.
 * - heuristic: plano determinístico, sem IA.
 */
export const PlannerStrategySchema = z.enum(['orchestrator', 'local-agent', 'heuristic']);
export type PlannerStrategy = z.infer<typeof PlannerStrategySchema>;

export const PermissionLevelSchema = z.enum(['read-only', 'workspace-write']);
export type PermissionLevel = z.infer<typeof PermissionLevelSchema>;

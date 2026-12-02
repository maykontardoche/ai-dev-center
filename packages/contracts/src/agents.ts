import { z } from 'zod';
import { AgentState, AgentTypeSchema, AuthStatusSchema, InstallStatusSchema } from './enums';

/**
 * Capacidades declaradas por cada adaptador. Um recurso só é `true` quando a
 * ferramenta oficial o suporta de fato — nunca simulado (spec 6.4).
 */
export const AgentCapabilitiesSchema = z.object({
  interactiveSession: z.boolean(),
  headlessExecution: z.boolean(),
  streamingEvents: z.boolean(),
  readOnlyMode: z.boolean(),
  workspaceWrite: z.boolean(),
  structuredOutput: z.boolean(),
  codeReview: z.boolean(),
  resumeSession: z.boolean(),
  authStatusCheck: z.boolean(),
  notes: z.array(z.string()).default([]),
});
export type AgentCapabilities = z.infer<typeof AgentCapabilitiesSchema>;

export const AuthMethodSchema = z.enum(['subscription', 'api-key', 'enterprise', 'unknown']);
export type AuthMethod = z.infer<typeof AuthMethodSchema>;

/** Relatório enviado pelo Desktop Agent. Contém apenas metadados — nunca segredos. */
export const AgentInstallationReportSchema = z.object({
  agentType: AgentTypeSchema,
  installStatus: InstallStatusSchema,
  version: z.string().max(64).nullable(),
  minimumVersion: z.string().max(64).nullable().optional(),
  authStatus: AuthStatusSchema,
  authMethod: AuthMethodSchema.default('unknown'),
  capabilities: AgentCapabilitiesSchema,
  /** Componentes detectados separadamente (ex.: Cursor Desktop vs. Cursor CLI). */
  components: z
    .array(z.object({ name: z.string().max(64), detected: z.boolean(), version: z.string().max(64).nullable() }))
    .default([]),
  busy: z.boolean().default(false),
  error: z.string().max(500).nullable().optional(),
  detectedAt: z.string(),
});
export type AgentInstallationReport = z.infer<typeof AgentInstallationReportSchema>;

export interface AgentUsabilityInput {
  installStatus: z.infer<typeof InstallStatusSchema>;
  authStatus: z.infer<typeof AuthStatusSchema>;
  capabilities: AgentCapabilities;
  busy?: boolean;
  error?: string | null;
  deviceOnline: boolean;
}

/** Deriva o estado exibido (spec 6.5) a partir dos dados detectados. */
export function deriveAgentState(input: AgentUsabilityInput & { running?: boolean }): AgentState {
  if (!input.deviceOnline) return 'DISCONNECTED';
  if (input.error) return 'ERROR';
  if (input.installStatus === 'NOT_INSTALLED') return 'NOT_INSTALLED';
  if (input.installStatus === 'OUTDATED') return 'OUTDATED';
  if (input.authStatus === 'PENDING') return 'AUTH_PENDING';
  if (input.authStatus !== 'AUTHENTICATED') return 'INSTALLED';
  if (input.running) return 'RUNNING';
  if (input.busy) return 'BUSY';
  if (!input.capabilities.headlessExecution) return 'AUTHENTICATED';
  return 'AVAILABLE';
}

/** Um agente é utilizável para tarefas de IA quando instalado, autenticado e com execução automatizada oficial. */
export function isAgentUsable(input: AgentUsabilityInput): boolean {
  return (
    input.deviceOnline &&
    !input.error &&
    input.installStatus === 'INSTALLED' &&
    input.authStatus === 'AUTHENTICATED' &&
    input.capabilities.headlessExecution
  );
}

/** Evento normalizado de execução de agente (saída já redigida pelo Desktop Agent). */
export const AgentEventSchema = z.object({
  ts: z.string(),
  kind: z.enum(['status', 'message', 'thinking', 'tool', 'command', 'result', 'error', 'stderr', 'raw']),
  text: z.string().max(20_000),
  meta: z.record(z.unknown()).optional(),
});
export type AgentEvent = z.infer<typeof AgentEventSchema>;

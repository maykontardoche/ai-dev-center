import { z } from 'zod';
import {
  AGENT_TYPES,
  AgentTypeSchema,
  ExecutionModeSchema,
  PlannerStrategySchema,
  RoleSchema,
  ShellProfileSchema,
  UserStatusSchema,
} from './enums';
import { ModelNameSchema, OrchestratorSpecSchema, TeamSchema } from './team';

export const API_VERSION = 'v1';

// ---------- Auth ----------
export const DevLoginSchema = z.object({
  email: z.string().email().max(200),
  name: z.string().min(2).max(120),
});
export type DevLoginInput = z.infer<typeof DevLoginSchema>;

// ---------- Pareamento de dispositivos (fluxo inspirado no OAuth Device Authorization Grant — RFC 8628) ----------
export const PairingStartSchema = z.object({
  deviceName: z.string().min(1).max(120),
  operatingSystem: z.string().min(1).max(120),
  desktopAgentVersion: z.string().min(1).max(40),
  publicKeyFingerprint: z.string().max(200).optional(),
});
export type PairingStartInput = z.infer<typeof PairingStartSchema>;

export const PairingStartResponseSchema = z.object({
  pairingId: z.string(),
  userCode: z.string(),
  pollSecret: z.string(),
  verificationUrl: z.string(),
  expiresAt: z.string(),
  intervalSec: z.number(),
});
export type PairingStartResponse = z.infer<typeof PairingStartResponseSchema>;

export const PairingApproveSchema = z.object({
  userCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/, 'Código inválido'),
});

export const PairingPollSchema = z.object({
  pairingId: z.string().min(10).max(64),
  pollSecret: z.string().min(20).max(200),
});

export const PairingPollResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending') }),
  z.object({ status: z.literal('expired') }),
  z.object({ status: z.literal('denied') }),
  z.object({
    status: z.literal('approved'),
    deviceId: z.string(),
    deviceToken: z.string(),
    tokenExpiresAt: z.string(),
    user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  }),
]);
export type PairingPollResponse = z.infer<typeof PairingPollResponseSchema>;

// ---------- Usuário / configurações ----------
export const UpdateUserSettingsSchema = z.object({
  defaultAgent: AgentTypeSchema.nullable().optional(),
  autoSelectAgent: z.boolean().optional(),
  defaultMode: ExecutionModeSchema.optional(),
  onboardingCompleted: z.boolean().optional(),
  /** Equipe padrão do usuário (IA + modelo + função de cada membro). */
  team: TeamSchema.optional(),
  orchestrator: OrchestratorSpecSchema.optional(),
  sounds: z.boolean().optional(),
});
export type UpdateUserSettingsInput = z.infer<typeof UpdateUserSettingsSchema>;

// ---------- Projetos ----------
export const ProjectSettingsSchema = z.object({
  allowedAgents: z.array(AgentTypeSchema).default([...AGENT_TYPES]),
  /** Agentes que existiam quando a lista foi salva — novos agentes entram liberados. */
  knownAgents: z.array(AgentTypeSchema).optional(),
  isolateMissions: z.boolean().default(true),
  testCommandHint: z.string().max(200).optional(),
  sensitive: z.boolean().default(false),
});
export type ProjectSettings = z.infer<typeof ProjectSettingsSchema>;

export const UpdateProjectSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  settings: ProjectSettingsSchema.partial().optional(),
});
export type UpdateProjectInput = z.infer<typeof UpdateProjectSchema>;

// ---------- Missões (NEXUS) ----------
export const CreateMissionSchema = z.object({
  projectId: z.string().min(1),
  prompt: z.string().trim().min(8, 'Descreva a missão com pelo menos 8 caracteres').max(8000),
  mode: ExecutionModeSchema.optional(),
  agentPreference: z.union([AgentTypeSchema, z.literal('auto'), z.literal('default')]).default('default'),
  planner: PlannerStrategySchema.default('orchestrator'),
  isolate: z.boolean().optional(),
  reviewWithSecondAgent: z.boolean().default(true),
  /** Modo orquestrador: qual IA comanda e quais executam. */
  orchestratorAgent: AgentTypeSchema.optional(),
  orchestratorModel: ModelNameSchema.nullable().optional(),
  /** Legado: lista simples de agentes executores (vira uma equipe full-stack). */
  workerAgents: z.array(AgentTypeSchema).max(5).optional(),
  /** Equipe completa: IA + modelo + função de cada membro. */
  team: TeamSchema.optional(),
  maxRounds: z.number().int().min(1).max(12).default(6),
  /** Salvar esta equipe/orquestrador como padrão do usuário. */
  saveTeamAsDefault: z.boolean().optional(),
});
export type CreateMissionInput = z.infer<typeof CreateMissionSchema>;

export const EditPlanSchema = z.object({
  steps: z
    .array(
      z.object({
        taskId: z.string(),
        title: z.string().min(3).max(120).optional(),
        description: z.string().min(3).max(4000).optional(),
        agent: AgentTypeSchema.optional(),
        remove: z.boolean().optional(),
      }),
    )
    .max(12),
});
export type EditPlanInput = z.infer<typeof EditPlanSchema>;

export const DecisionSchema = z.object({
  comment: z.string().max(1000).optional(),
});

// ---------- Sessões de terminal ----------
export const CreateSessionSchema = z.object({
  deviceId: z.string().min(1),
  projectId: z.string().min(1),
  shell: ShellProfileSchema.default('powershell'),
  cols: z.number().int().min(20).max(500).default(120),
  rows: z.number().int().min(5).max(200).default(32),
});
export type CreateSessionInput = z.infer<typeof CreateSessionSchema>;

// ---------- Administração ----------
export const AdminUpdateUserSchema = z.object({
  role: RoleSchema.optional(),
  status: UserStatusSchema.optional(),
});

export const OrgPolicySchema = z.object({
  allowedAgents: z.array(AgentTypeSchema).min(1),
  knownAgents: z.array(AgentTypeSchema).optional(),
  allowAutonomousMode: z.boolean(),
  defaultMode: ExecutionModeSchema,
  maxTaskDurationMinutes: z.number().int().min(1).max(240),
  maxParallelTasksPerDevice: z.number().int().min(1).max(8),
  maxTaskAttempts: z.number().int().min(1).max(5),
  allowRemoteTerminal: z.boolean(),
  auditRetentionDays: z.number().int().min(30).max(3650),
  requireApprovalForCritical: z.literal(true).default(true),
});
export type OrgPolicy = z.infer<typeof OrgPolicySchema>;

export const DEFAULT_ORG_POLICY: OrgPolicy = {
  allowedAgents: [...AGENT_TYPES],
  knownAgents: [...AGENT_TYPES],
  allowAutonomousMode: false,
  defaultMode: 'HYBRID',
  maxTaskDurationMinutes: 45,
  maxParallelTasksPerDevice: 4,
  maxTaskAttempts: 2,
  allowRemoteTerminal: true,
  auditRetentionDays: 365,
  requireApprovalForCritical: true,
};

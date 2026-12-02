import { z } from 'zod';
import { AgentEventSchema, AgentInstallationReportSchema } from './agents';
import {
  AgentTypeSchema,
  PermissionLevelSchema,
  RiskLevelSchema,
  ShellProfileSchema,
  TaskKindSchema,
} from './enums';
import { OrgPolicySchema } from './api';
import { ModelNameSchema } from './team';

/** Versão do protocolo de eventos em tempo real — enviada no handshake e validada pelo servidor. */
export const PROTOCOL_VERSION = 1;

export const WS_NAMESPACE_DEVICE = '/device';
export const WS_NAMESPACE_WEB = '/web';

/** Eventos Desktop Agent → servidor. */
export const DeviceEvents = {
  heartbeat: 'device.heartbeat',
  agentsDetected: 'agent.detected',
  projectUpsert: 'project.upsert',
  projectRemoved: 'project.removed',
  taskAccepted: 'task.accepted',
  taskProgress: 'task.progress',
  taskLocalApproval: 'task.awaiting_approval',
  taskCompleted: 'task.completed',
  taskFailed: 'task.failed',
  taskSync: 'task.sync',
  sessionOpened: 'session.opened',
  sessionOutput: 'session.output',
  sessionClosed: 'session.closed',
  emergencyStop: 'device.emergency_stop',
} as const;

/** Eventos servidor → Desktop Agent. */
export const ServerToDeviceEvents = {
  taskDispatch: 'task.dispatch',
  taskCancel: 'task.cancel',
  sessionOpen: 'session.open',
  sessionInput: 'session.input',
  sessionResize: 'session.resize',
  sessionClose: 'session.close',
  sessionReplay: 'session.replay',
  detectAgents: 'agent.detect_request',
  addProjectRequest: 'project.add_request',
  policyUpdate: 'policy.update',
  revoked: 'device.revoked',
  welcome: 'device.welcome',
  workspaceList: 'workspace.list',
  workspaceCreateProject: 'workspace.create_project',
  workspaceImportProject: 'workspace.import_project',
  workspaceAddRoot: 'workspace.add_root',
} as const;

/** Eventos servidor → painel web. */
export const WebEvents = {
  deviceStatus: 'device.status',
  agentsUpdated: 'agents.updated',
  projectsUpdated: 'projects.updated',
  missionUpdated: 'mission.updated',
  taskUpdated: 'task.updated',
  taskEvent: 'task.event',
  approvalRequested: 'approval.requested',
  approvalDecided: 'approval.decided',
  sessionOpened: 'session.opened',
  sessionOutput: 'session.output',
  sessionClosed: 'session.closed',
  notification: 'notification',
} as const;

/** Eventos painel web → servidor. */
export const WebClientEvents = {
  sessionInput: 'session.input',
  sessionResize: 'session.resize',
  sessionAttach: 'session.attach',
} as const;

// ---------- Payloads Desktop → servidor ----------
export const HeartbeatSchema = z.object({
  desktopAgentVersion: z.string().max(40),
  uptimeSec: z.number().nonnegative(),
  paused: z.boolean().default(false),
  activeTasks: z.array(z.string()).max(64),
  activeSessions: z.array(z.string()).max(64),
});

export const AgentsDetectedSchema = z.object({
  agents: z.array(AgentInstallationReportSchema).max(10),
});

export const ProjectUpsertSchema = z.object({
  projectId: z.string().uuid(),
  name: z.string().min(1).max(120),
  /** Caminho exibido apenas como referência. O servidor nunca o usa para executar nada. */
  localPathDisplay: z.string().max(400),
  isGitRepo: z.boolean(),
  repositoryUrl: z.string().max(400).nullable(),
  currentBranch: z.string().max(200).nullable(),
  defaultBranch: z.string().max(200).nullable(),
});
export type ProjectUpsert = z.infer<typeof ProjectUpsertSchema>;

export const TaskRefSchema = z.object({ taskId: z.string() });

export const TaskProgressSchema = z.object({
  taskId: z.string(),
  events: z.array(AgentEventSchema).min(1).max(200),
});

export const TaskResultSchema = z.object({
  exitCode: z.number().int().nullable(),
  durationMs: z.number().nonnegative(),
  costUsd: z.number().nonnegative().nullable().optional(),
  summary: z.string().max(20_000),
  changedFiles: z.array(z.string().max(400)).max(500).default([]),
  diffStat: z.string().max(5000).nullable().optional(),
  branch: z.string().max(200).nullable().optional(),
  workspace: z.enum(['project', 'worktree']).default('project'),
  structured: z.unknown().optional(),
});
export type TaskResult = z.infer<typeof TaskResultSchema>;

export const TaskCompletedSchema = z.object({ taskId: z.string(), result: TaskResultSchema });

export const TaskFailedSchema = z.object({
  taskId: z.string(),
  error: z.string().max(4000),
  retryable: z.boolean().default(false),
  cancelled: z.boolean().default(false),
});

export const TaskLocalApprovalSchema = z.object({ taskId: z.string(), reason: z.string().max(1000) });

export const TaskSyncSchema = z.object({ running: z.array(z.string()).max(64) });

export const SessionOpenedSchema = z.object({ sessionId: z.string(), pid: z.number().int().nullable() });
export const SessionOutputSchema = z.object({
  sessionId: z.string(),
  data: z.string().max(256_000),
  replay: z.boolean().optional(),
});
export const SessionClosedSchema = z.object({
  sessionId: z.string(),
  exitCode: z.number().int().nullable(),
  reason: z.string().max(500).optional(),
});

export const EmergencyStopSchema = z.object({ stoppedTasks: z.array(z.string()), stoppedSessions: z.array(z.string()) });

// ---------- Payloads servidor → Desktop ----------
export const TaskDispatchSchema = z.object({
  taskId: z.string(),
  missionId: z.string(),
  idempotencyKey: z.string(),
  attempt: z.number().int().min(1),
  projectId: z.string(),
  agent: AgentTypeSchema,
  kind: TaskKindSchema,
  title: z.string(),
  instructions: z.string().max(40_000),
  permission: PermissionLevelSchema,
  risk: RiskLevelSchema,
  isolation: z.object({ mode: z.enum(['none', 'worktree']), key: z.string() }),
  timeoutSec: z.number().int().min(30).max(14_400),
  structuredOutput: z.enum(['plan', 'orchestrator']).nullable().default(null),
  requireLocalConfirmation: z.boolean().default(false),
  /** Modelo escolhido pelo usuário para este membro (validado novamente no Desktop Agent). */
  model: ModelNameSchema.nullable().optional(),
  /** Membro da equipe e sua função (exibição no quadro da equipe). */
  member: z.object({ id: z.string().max(40), label: z.string().max(80) }).nullable().optional(),
  /** Arquivos/pastas sob responsabilidade desta tarefa (vazio = sem restrição declarada). */
  scope: z.array(z.string().max(200)).max(20).default([]),
});
export type TaskDispatch = z.infer<typeof TaskDispatchSchema>;

export const SessionOpenSchema = z.object({
  sessionId: z.string(),
  projectId: z.string(),
  shell: ShellProfileSchema,
  cols: z.number().int().min(20).max(500),
  rows: z.number().int().min(5).max(200),
});
export type SessionOpen = z.infer<typeof SessionOpenSchema>;

export const SessionInputSchema = z.object({ sessionId: z.string(), data: z.string().max(64_000) });
export const SessionResizeSchema = z.object({
  sessionId: z.string(),
  cols: z.number().int().min(20).max(500),
  rows: z.number().int().min(5).max(200),
});
export const SessionRefSchema = z.object({ sessionId: z.string() });

export const DeviceWelcomeSchema = z.object({
  deviceId: z.string(),
  user: z.object({ id: z.string(), name: z.string() }),
  policy: OrgPolicySchema,
  serverTime: z.string(),
  rotatedToken: z.object({ token: z.string(), expiresAt: z.string() }).nullable(),
});
export type DeviceWelcome = z.infer<typeof DeviceWelcomeSchema>;

export type AckResponse = { ok: true; data?: unknown } | { ok: false; error: string };

export { AgentTypeSchema, ShellProfileSchema };

import type {
  AgentCapabilities,
  AgentEvent,
  AgentInstallationReport,
  AgentType,
  AuthMethod,
  AuthStatus,
  PermissionLevel,
  TaskKind,
} from '@adc/contracts';

export interface AuthenticationInfo {
  status: AuthStatus;
  method: AuthMethod;
  /** Texto curto e seguro para exibição (nunca contém e-mail, token ou organização). */
  detail?: string;
}

export interface HeadlessRunOptions {
  /** Diretório de trabalho JÁ validado pelo Desktop Agent. */
  cwd: string;
  prompt: string;
  /** Preâmbulo de política confiável (anexado ao system prompt quando suportado). */
  policyPreamble: string;
  permission: PermissionLevel;
  taskKind: TaskKind;
  timeoutSec: number;
  isGitRepo: boolean;
  /** JSON Schema para saída estruturada, quando o adaptador suportar. */
  outputSchema?: object | null;
  /** Modelo escolhido pelo usuário (já validado). null/undefined = padrão da ferramenta. */
  model?: string | null;
  env?: NodeJS.ProcessEnv;
  onEvent: (event: AgentEvent) => void;
}

export interface HeadlessRunResult {
  exitCode: number | null;
  durationMs: number;
  finalText: string;
  costUsd?: number | null;
  structured?: unknown;
  isError: boolean;
  errorMessage?: string;
}

/** Execução em andamento — representa uma AgentSession (spec 6.4). */
export interface AgentRun {
  readonly id: string;
  readonly pid: number | null;
  readonly startedAt: Date;
  readonly done: Promise<HeadlessRunResult>;
  status(): 'running' | 'exited';
  stop(reason?: string): Promise<void>;
}

export interface InteractiveCommand {
  command: string;
  args: string[];
}

/**
 * Contrato comum dos adaptadores (spec 6.4).
 * Métodos não suportados retornam `null`/lançam `UnsupportedOperationError` — nunca simulam.
 */
export interface AgentAdapter {
  readonly id: AgentType;
  readonly displayName: string;
  readonly minimumVersion: string | null;
  readonly docsUrl: string;
  readonly installHint: string;
  readonly loginHint: string;

  detectInstallation(): Promise<AgentInstallationReport>;
  getCapabilities(): Promise<AgentCapabilities>;
  getVersion(): Promise<string | null>;
  getAuthenticationStatus(): Promise<AuthenticationInfo>;

  /** Comando para sessão interativa no terminal integrado (null se não suportado). */
  getInteractiveCommand(): Promise<InteractiveCommand | null>;

  /** Inicia execução automatizada via interface oficial (somente se capabilities.headlessExecution). */
  startSession(options: HeadlessRunOptions): Promise<AgentRun>;
  getSessionStatus(sessionId: string): Promise<'running' | 'exited' | 'unknown'>;
  stopSession(sessionId: string): Promise<void>;
}

export class UnsupportedOperationError extends Error {
  constructor(agent: string, operation: string) {
    super(`${agent} não suporta a operação "${operation}" pelas interfaces oficiais disponíveis.`);
    this.name = 'UnsupportedOperationError';
  }
}

export const NO_CAPABILITIES: AgentCapabilities = {
  interactiveSession: false,
  headlessExecution: false,
  streamingEvents: false,
  readOnlyMode: false,
  workspaceWrite: false,
  structuredOutput: false,
  codeReview: false,
  resumeSession: false,
  authStatusCheck: false,
  notes: [],
};

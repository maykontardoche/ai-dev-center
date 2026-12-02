import {
  AGENT_LABELS,
  type AgentCapabilities,
  AgentCapabilitiesSchema,
  type AgentState,
  type AgentType,
  AgentTypeSchema,
  type AuthStatus,
  type InstallStatus,
  deriveAgentState,
  isAgentUsable,
} from '@adc/contracts';
import type { AgentAvailability } from '@adc/nexus';
import type { AgentInstallation } from '@adc/database';

export interface AgentView {
  id: string;
  deviceId: string;
  agentType: AgentType;
  label: string;
  version: string | null;
  minimumVersion: string | null;
  installStatus: InstallStatus;
  authStatus: AuthStatus;
  authMethod: string;
  capabilities: AgentCapabilities;
  components: Array<{ name: string; detected: boolean; version: string | null }>;
  state: AgentState;
  usable: boolean;
  unavailableReason: string | null;
  busy: boolean;
  error: string | null;
  detectedAt: string;
}

const EMPTY_CAPS: AgentCapabilities = {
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

function reasonFor(state: AgentState, label: string): string | null {
  switch (state) {
    case 'AVAILABLE':
    case 'RUNNING':
    case 'BUSY':
      return null;
    case 'DISCONNECTED':
      return 'O Desktop Agent está offline.';
    case 'NOT_INSTALLED':
      return `${label} não está instalado neste computador.`;
    case 'OUTDATED':
      return `A versão instalada do ${label} é anterior à mínima suportada.`;
    case 'AUTH_PENDING':
      return `${label} está instalado, mas a autenticação está pendente. Faça login pelo fluxo oficial da ferramenta.`;
    case 'INSTALLED':
      return `Não foi possível confirmar a autenticação do ${label}.`;
    case 'AUTHENTICATED':
      return `${label} não oferece execução automatizada oficial nesta instalação.`;
    case 'ERROR':
      return `Erro ao detectar o ${label}.`;
  }
}

export function toAgentView(row: AgentInstallation, deviceOnline: boolean): AgentView | null {
  const type = AgentTypeSchema.safeParse(row.agentType);
  if (!type.success) return null;
  const caps = AgentCapabilitiesSchema.safeParse(row.capabilities);
  const capabilities = caps.success ? caps.data : EMPTY_CAPS;
  const input = {
    installStatus: row.installationStatus as InstallStatus,
    authStatus: row.authenticationStatus as AuthStatus,
    capabilities,
    busy: row.busy,
    error: row.error,
    deviceOnline,
  };
  const state = deriveAgentState(input);
  const label = AGENT_LABELS[type.data];
  return {
    id: row.id,
    deviceId: row.deviceId,
    agentType: type.data,
    label,
    version: row.version,
    minimumVersion: row.minimumVersion,
    installStatus: input.installStatus,
    authStatus: input.authStatus,
    authMethod: row.authMethod,
    capabilities,
    components: Array.isArray(row.components) ? (row.components as AgentView['components']) : [],
    state,
    usable: isAgentUsable(input),
    unavailableReason: reasonFor(state, label),
    busy: row.busy,
    error: row.error,
    detectedAt: row.detectedAt.toISOString(),
  };
}

export function toAvailability(view: AgentView): AgentAvailability {
  return {
    agent: view.agentType,
    usable: view.usable,
    capabilities: view.capabilities,
    busy: view.busy,
    unavailableReason: view.unavailableReason ?? undefined,
  };
}

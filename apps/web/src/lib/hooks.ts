'use client';

import useSWR from 'swr';
import type { AgentCapabilities, AgentState, AgentType, OrchestratorSpec, OrgPolicy, TeamMember } from '@adc/contracts';
import { fetcher } from './api';

export interface Me {
  id: string;
  name: string;
  email: string;
  role: 'ADMIN' | 'DEVELOPER' | 'AUDITOR';
  identityProvider: string;
  settings: {
    defaultAgent: AgentType | null;
    autoSelectAgent: boolean;
    defaultMode: 'SUPERVISED' | 'HYBRID' | 'AUTONOMOUS' | null;
    onboardingCompleted: boolean;
    team: TeamMember[] | null;
    orchestrator: OrchestratorSpec | null;
  };
  policy: Pick<OrgPolicy, 'allowAutonomousMode' | 'allowedAgents' | 'defaultMode' | 'allowRemoteTerminal'>;
}

export interface AgentView {
  id: string;
  deviceId: string;
  deviceName?: string;
  agentType: AgentType;
  label: string;
  version: string | null;
  installStatus: string;
  authStatus: string;
  authMethod: string;
  capabilities: AgentCapabilities;
  components: Array<{ name: string; detected: boolean; version: string | null }>;
  state: AgentState;
  usable: boolean;
  unavailableReason: string | null;
  detectedAt: string;
}

export interface DeviceView {
  id: string;
  name: string;
  operatingSystem: string;
  desktopAgentVersion: string;
  status: 'ONLINE' | 'OFFLINE' | 'REVOKED';
  paused: boolean;
  lastSeenAt: string | null;
  createdAt: string;
  revokedAt: string | null;
  tokenExpiresAt: string;
  projectCount: number;
  user?: { id: string; name: string; email: string };
  agents: AgentView[];
}

export interface ProjectView {
  id: string;
  name: string;
  localPath: string;
  isGitRepo: boolean;
  repositoryUrl: string | null;
  currentBranch: string | null;
  defaultBranch: string | null;
  settings: { allowedAgents: AgentType[]; isolateMissions: boolean; testCommandHint?: string; sensitive: boolean };
  device: { id: string; name: string; status: string; online: boolean };
  missionCount: number;
  lastMission: { id: string; title: string; status: string; createdAt: string } | null;
  updatedAt: string;
}

export interface Readiness {
  ready: boolean;
  steps: { paired: boolean; online: boolean; agentInstalled: boolean; agentUsable: boolean };
  missing: string[];
  usableAgents: AgentType[];
  allowedAgents: AgentType[];
}

export function useMe() {
  return useSWR<Me>('/users/me', fetcher, { revalidateOnFocus: false });
}

export function useDevices() {
  return useSWR<DeviceView[]>('/devices', fetcher);
}

export function useProjects() {
  return useSWR<ProjectView[]>('/projects', fetcher);
}

export function useReadiness() {
  return useSWR<Readiness>('/agents/readiness', fetcher, { refreshInterval: 15_000 });
}

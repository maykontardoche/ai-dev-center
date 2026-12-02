'use client';

import { useMemo, useState } from 'react';
import useSWR from 'swr';
import { type ExecutionMode, type TeamMember, type MissionStatus, type TaskKind, type TaskStatus, WebEvents } from '@adc/contracts';
import { fetcher } from './api';
import { useSocketEvent } from './realtime';

export interface MissionTask {
  id: string;
  key: string;
  title: string;
  description: string;
  kind: TaskKind;
  status: TaskStatus;
  selectedAgent: string | null;
  agentReason: string | null;
  memberId: string | null;
  model: string | null;
  role: string | null;
  scope: string[];
  risk: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  needsApproval: boolean;
  approved: boolean;
  dependsOn: string[];
  position: number;
  permission: string;
  attempt: number;
  maxAttempts: number;
  summary: string | null;
  error: string | null;
  changedFiles: string[];
  branch: string | null;
  costUsd: number | null;
  durationMs: number | null;
  startedAt: string | null;
  completedAt: string | null;
  result: { structured?: { thinking?: string; message?: string; status?: string; tasks?: Array<{ agent: string; title: string }> } } | null;
}

export interface MissionDetail {
  id: string;
  title: string;
  prompt: string;
  status: MissionStatus;
  mode: ExecutionMode;
  planner: 'orchestrator' | 'local-agent' | 'heuristic';
  planSource: string | null;
  planSummary: string | null;
  orchestratorAgent: string | null;
  orchestratorModel: string | null;
  workerAgents: string[];
  team: TeamMember[] | null;
  round: number;
  maxRounds: number;
  isolate: boolean;
  report: string | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  project: { id: string; name: string; isGitRepo: boolean; currentBranch: string | null };
  device: { id: string; name: string };
  tasks: MissionTask[];
  approvals: Array<{ id: string; status: string; action: string; title: string; reason: string; risk: string; taskId: string | null; createdAt: string }>;
}

export interface LiveEvent {
  taskId: string | null;
  eventType: string;
  message: string;
  createdAt: string;
}

/** Missão + eventos (histórico do banco + stream em tempo real via WebSocket). */
export function useMissionLive(id: string | null) {
  const { data: mission, mutate } = useSWR<MissionDetail>(id ? `/missions/${id}` : null, fetcher, { refreshInterval: 15_000 });
  const { data: initial } = useSWR<LiveEvent[]>(id ? `/missions/${id}/events` : null, fetcher, { revalidateOnFocus: false });
  const [live, setLive] = useState<LiveEvent[]>([]);

  useSocketEvent<{ missionId: string; taskId: string | null; events: Array<{ ts: string; kind: string; text: string }> }>(WebEvents.taskEvent, (p) => {
    if (p.missionId !== id) return;
    setLive((prev) => [...prev, ...p.events.map((e) => ({ taskId: p.taskId, eventType: e.kind, message: e.text, createdAt: e.ts }))].slice(-4000));
  });

  const events = useMemo(() => {
    const seen = new Set<string>();
    return [...(initial ?? []), ...live].filter((e) => {
      const k = `${e.taskId}|${e.createdAt}|${e.message.slice(0, 80)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [initial, live]);

  return { mission, events, mutate };
}

export const isActiveStatus = (s: TaskStatus) => ['QUEUED', 'RUNNING', 'IN_REVIEW', 'TESTING'].includes(s);

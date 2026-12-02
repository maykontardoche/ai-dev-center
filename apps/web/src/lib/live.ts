'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { type MissionStatus, type TaskKind, type TaskStatus, type TeamMember, WebEvents } from '@adc/contracts';
import { fetcher } from './api';
import { useSocketEvent } from './realtime';

export interface LiveTask {
  id: string;
  key: string;
  title: string;
  kind: TaskKind;
  status: TaskStatus;
  selectedAgent: string | null;
  memberId: string | null;
  model: string | null;
  role: string | null;
  scope: string[];
  startedAt: string | null;
}

export interface LiveMissionSummary {
  id: string;
  title: string;
  status: MissionStatus;
  planner: 'orchestrator' | 'local-agent' | 'heuristic';
  orchestratorAgent: string | null;
  orchestratorModel: string | null;
  workerAgents: string[];
  team: TeamMember[] | null;
  round: number;
  maxRounds: number;
  createdAt: string;
  startedAt: string | null;
  project: { id: string; name: string };
  device: { id: string; name: string };
  tasks: LiveTask[];
  lastEvent: { taskId: string; eventType: string; message: string; createdAt: string } | null;
}

export interface LiveProject {
  id: string;
  name: string;
  missions: LiveMissionSummary[];
}

/** Missões ativas agrupadas por projeto + último evento de cada uma em tempo real. */
export function useLiveProjects() {
  const { data, mutate, isLoading } = useSWR<LiveMissionSummary[]>('/missions/live', fetcher, { refreshInterval: 8000 });
  const [ticker, setTicker] = useState<Record<string, { taskId: string | null; kind: string; text: string; at: string }>>({});
  useSocketEvent<{ missionId: string; taskId: string | null; events: Array<{ ts: string; kind: string; text: string }> }>(WebEvents.taskEvent, (p) => {
    const last = [...p.events].reverse().find((e) => ['message', 'tool', 'command', 'result', 'thinking'].includes(e.kind));
    if (last) setTicker((t) => ({ ...t, [p.missionId]: { taskId: p.taskId, kind: last.kind, text: last.text.slice(0, 300), at: last.ts } }));
  });
  const projects: LiveProject[] = [];
  for (const m of data ?? []) {
    let p = projects.find((x) => x.id === m.project.id);
    if (!p) projects.push((p = { id: m.project.id, name: m.project.name, missions: [] }));
    p.missions.push(m);
  }
  return { projects, missions: data, ticker, mutate, isLoading };
}

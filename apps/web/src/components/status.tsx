'use client';

import {
  AGENT_LABELS,
  AGENT_STATE_LABELS,
  type AgentState,
  type AgentType,
  MISSION_STATUS_LABELS,
  type MissionStatus,
  TASK_STATUS_LABELS,
  type TaskStatus,
} from '@adc/contracts';
import { Badge, Dot } from './ui';

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  const tone =
    status === 'COMPLETED' ? 'ok' : status === 'FAILED' ? 'bad' : status === 'CANCELLED' ? 'neutral' : status === 'AWAITING_APPROVAL' ? 'warn' : ['RUNNING', 'IN_REVIEW', 'TESTING', 'QUEUED'].includes(status) ? 'info' : 'neutral';
  return (
    <Badge tone={tone}>
      {['RUNNING', 'IN_REVIEW', 'TESTING'].includes(status) && <Dot tone="info" pulse />}
      {TASK_STATUS_LABELS[status]}
    </Badge>
  );
}

export function MissionStatusBadge({ status }: { status: MissionStatus }) {
  const tone = status === 'COMPLETED' ? 'ok' : status === 'FAILED' ? 'bad' : status === 'CANCELLED' ? 'neutral' : status.startsWith('AWAITING') ? 'warn' : 'accent';
  return (
    <Badge tone={tone}>
      {(status === 'RUNNING' || status === 'PLANNING') && <Dot tone="accent" pulse />}
      {MISSION_STATUS_LABELS[status]}
    </Badge>
  );
}

export function AgentStateBadge({ state }: { state: AgentState }) {
  const tone = state === 'AVAILABLE' ? 'ok' : state === 'RUNNING' || state === 'BUSY' ? 'info' : state === 'AUTH_PENDING' || state === 'OUTDATED' || state === 'INSTALLED' ? 'warn' : state === 'ERROR' ? 'bad' : 'neutral';
  return <Badge tone={tone}>{AGENT_STATE_LABELS[state]}</Badge>;
}

const AGENT_COLORS: Record<AgentType, string> = {
  'claude-code': 'from-[#d97757] to-[#f0a27f]',
  codex: 'from-[#10a37f] to-[#5fd4b4]',
  copilot: 'from-[#6e40c9] to-[#b48cff]',
  gemini: 'from-[#1a73e8] to-[#8ab4f8]',
  cursor: 'from-[#5b6cff] to-[#a0a9ff]',
};

const AGENT_LETTERS: Record<string, string> = { 'claude-code': 'C', codex: 'X', copilot: 'Gh', gemini: 'G', cursor: 'Cu' };

export function AgentAvatar({ agent, size = 28 }: { agent: AgentType | string | null; size?: number }) {
  const a = (agent ?? 'claude-code') as AgentType;
  const letter = AGENT_LETTERS[a] ?? '?';
  return (
    <span
      title={AGENT_LABELS[a] ?? String(agent)}
      style={{ width: size, height: size, fontSize: size * 0.38 }}
      className={`inline-flex shrink-0 items-center justify-center rounded-lg bg-gradient-to-br font-bold text-white shadow-inner ${AGENT_COLORS[a] ?? 'from-zinc-600 to-zinc-500'}`}
    >
      {letter}
    </span>
  );
}

export function AgentName({ agent }: { agent: string | null }) {
  if (!agent) return <span className="text-muted">—</span>;
  return (
    <span className="inline-flex items-center gap-2">
      <AgentAvatar agent={agent} size={20} />
      {AGENT_LABELS[agent as AgentType] ?? agent}
    </span>
  );
}

'use client';

import { History } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';
import { AGENT_LABELS, AGENT_TYPES, TASK_KIND_LABELS, TASK_STATUS_LABELS, type TaskKind, type TaskStatus } from '@adc/contracts';
import { AgentName, TaskStatusBadge } from '@/components/status';
import { Badge, Card, Empty, Loading, PageHeader, Select } from '@/components/ui';
import { fetcher } from '@/lib/api';
import { dateTime, duration } from '@/lib/format';

interface TaskRow {
  id: string;
  title: string;
  kind: TaskKind;
  status: TaskStatus;
  selectedAgent: string | null;
  changedFiles: string[];
  durationMs: number | null;
  costUsd: number | null;
  createdAt: string;
  mission: { id: string; title: string };
  project: { id: string; name: string };
}

export default function HistoryPage() {
  const [status, setStatus] = useState('');
  const [agent, setAgent] = useState('');
  const qs = new URLSearchParams({ take: '200', ...(status ? { status } : {}), ...(agent ? { agent } : {}) });
  const { data } = useSWR<TaskRow[]>(`/tasks?${qs}`, fetcher);

  return (
    <>
      <PageHeader
        eyebrow="Histórico individual"
        title="Execuções"
        description="Todas as etapas executadas pelos agentes no(s) seu(s) computador(es)."
        actions={
          <>
            <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-44">
              <option value="">Todos os status</option>
              {(['COMPLETED', 'FAILED', 'CANCELLED', 'RUNNING', 'AWAITING_APPROVAL'] as TaskStatus[]).map((s) => (
                <option key={s} value={s}>
                  {TASK_STATUS_LABELS[s]}
                </option>
              ))}
            </Select>
            <Select value={agent} onChange={(e) => setAgent(e.target.value)} className="w-40">
              <option value="">Todos os agentes</option>
              {AGENT_TYPES.map((a) => (
                <option key={a} value={a}>
                  {AGENT_LABELS[a]}
                </option>
              ))}
            </Select>
          </>
        }
      />
      <Card>
        {!data ? (
          <Loading />
        ) : data.length === 0 ? (
          <Empty icon={<History className="h-7 w-7" />} title="Nenhuma execução encontrada" />
        ) : (
          <div className="-m-5 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line text-left text-xs text-muted">
                <tr>
                  <th className="px-5 py-3 font-medium">Etapa</th>
                  <th className="px-3 py-3 font-medium">Tipo</th>
                  <th className="px-3 py-3 font-medium">Agente</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-3 py-3 font-medium">Arquivos</th>
                  <th className="px-3 py-3 font-medium">Duração</th>
                  <th className="px-5 py-3 font-medium">Data</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.map((t) => (
                  <tr key={t.id} className="hover:bg-white/[0.02]">
                    <td className="max-w-sm px-5 py-3">
                      <Link href={`/missions/${t.mission.id}`} className="block truncate hover:text-accent">
                        {t.title}
                      </Link>
                      <div className="truncate text-xs text-muted">
                        {t.project.name} · {t.mission.title}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <Badge>{TASK_KIND_LABELS[t.kind]}</Badge>
                    </td>
                    <td className="px-3 py-3 text-xs">
                      <AgentName agent={t.selectedAgent} />
                    </td>
                    <td className="px-3 py-3">
                      <TaskStatusBadge status={t.status} />
                    </td>
                    <td className="px-3 py-3 text-xs text-muted">{t.changedFiles.length || '—'}</td>
                    <td className="px-3 py-3 text-xs text-muted">{duration(t.durationMs)}</td>
                    <td className="px-5 py-3 text-xs whitespace-nowrap text-muted">{dateTime(t.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

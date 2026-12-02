'use client';

import { Check, ClipboardCheck, ShieldAlert, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';
import { TASK_KIND_LABELS, type TaskKind } from '@adc/contracts';
import { AgentName } from '@/components/status';
import { Badge, Button, Card, Empty, ErrorBox, Input, Loading, PageHeader } from '@/components/ui';
import { api, fetcher } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { playSound } from '@/lib/sounds';

interface Approval {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
  action: 'PLAN' | 'TASK_EXECUTION' | 'CRITICAL_OPERATION';
  risk: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  title: string;
  reason: string;
  comment: string | null;
  createdAt: string;
  decidedAt: string | null;
  mission: { id: string; title: string; project: { name: string } } | null;
  task: { id: string; title: string; kind: TaskKind; selectedAgent: string | null } | null;
}

const ACTION_LABEL = { PLAN: 'Aprovação de plano', TASK_EXECUTION: 'Execução de etapa', CRITICAL_OPERATION: 'Operação crítica' };
const RISK_TONE = { LOW: 'neutral', MEDIUM: 'info', HIGH: 'warn', CRITICAL: 'bad' } as const;
const STATUS_TONE = { PENDING: 'warn', APPROVED: 'ok', REJECTED: 'bad', EXPIRED: 'neutral' } as const;
const STATUS_LABEL = { PENDING: 'Pendente', APPROVED: 'Aprovada', REJECTED: 'Rejeitada', EXPIRED: 'Expirada' };

export default function ApprovalsPage() {
  const { data, mutate } = useSWR<Approval[]>('/approvals', fetcher);
  const [busy, setBusy] = useState<string | null>(null);
  const [comments, setComments] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const pending = data?.filter((a) => a.status === 'PENDING') ?? [];
  const history = data?.filter((a) => a.status !== 'PENDING') ?? [];

  const decide = async (a: Approval, approve: boolean) => {
    setBusy(a.id + approve);
    setError(null);
    try {
      await api(`/approvals/${a.id}/${approve ? 'approve' : 'reject'}`, { method: 'POST', body: { comment: comments[a.id] || undefined } });
      playSound(approve ? 'approve' : 'reject');
      await mutate();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHeader eyebrow="Controle humano" title="Aprovações" description="Operações críticas, planos e etapas que exigem sua decisão. Toda decisão é registrada na auditoria." />
      <ErrorBox error={error} />
      {!data ? (
        <Loading />
      ) : (
        <div className="space-y-6">
          {pending.length === 0 ? (
            <Empty icon={<ClipboardCheck className="h-7 w-7" />} title="Nenhuma aprovação pendente">
              Quando o NEXUS precisar da sua autorização, ela aparece aqui e você é notificado.
            </Empty>
          ) : (
            <div className="space-y-3">
              {pending.map((a) => (
                <div key={a.id} className="glass rounded-2xl border-amber-400/25 p-5">
                  <div className="flex flex-wrap items-start gap-4">
                    <ShieldAlert className="h-7 w-7 shrink-0 text-amber-300" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="warn">{ACTION_LABEL[a.action]}</Badge>
                        <Badge tone={RISK_TONE[a.risk]}>risco {a.risk}</Badge>
                        <span className="text-xs text-muted">{timeAgo(a.createdAt)}</span>
                      </div>
                      <div className="mt-2 font-medium">{a.title}</div>
                      {a.mission && (
                        <Link href={`/missions/${a.mission.id}`} className="text-xs text-accent hover:underline">
                          {a.mission.title} · {a.mission.project.name}
                        </Link>
                      )}
                      <p className="mt-2 text-sm whitespace-pre-wrap text-zinc-300">{a.reason}</p>
                      {a.task && (
                        <div className="mt-2 flex items-center gap-3 text-xs text-muted">
                          <span>{TASK_KIND_LABELS[a.task.kind]}</span>
                          <AgentName agent={a.task.selectedAgent} />
                        </div>
                      )}
                      <Input className="mt-3" placeholder="Comentário (opcional, fica na auditoria)" value={comments[a.id] ?? ''} onChange={(e) => setComments({ ...comments, [a.id]: e.target.value })} />
                    </div>
                    <div className="flex gap-2">
                      <Button variant="danger" icon={<X className="h-4 w-4" />} loading={busy === a.id + 'false'} onClick={() => decide(a, false)}>
                        Rejeitar
                      </Button>
                      <Button variant="success" icon={<Check className="h-4 w-4" />} loading={busy === a.id + 'true'} onClick={() => decide(a, true)}>
                        Aprovar
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
          <Card title="Histórico de decisões">
            {history.length === 0 ? (
              <div className="text-sm text-muted">Sem decisões anteriores.</div>
            ) : (
              <div className="-my-2 divide-y divide-line">
                {history.map((a) => (
                  <div key={a.id} className="flex items-center gap-3 py-2.5 text-sm">
                    <Badge tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status]}</Badge>
                    <span className="flex-1 truncate">{a.title}</span>
                    {a.comment && <span className="hidden max-w-xs truncate text-xs text-muted md:inline">“{a.comment}”</span>}
                    <span className="text-xs text-muted">{timeAgo(a.decidedAt ?? a.createdAt)}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </>
  );
}

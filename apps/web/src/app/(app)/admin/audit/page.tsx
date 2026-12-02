'use client';

import { ScrollText } from 'lucide-react';
import { useState } from 'react';
import useSWRInfinite from 'swr/infinite';
import { Badge, Button, Card, Empty, Input, Loading, PageHeader, Select } from '@/components/ui';
import { fetcher } from '@/lib/api';
import { dateTime } from '@/lib/format';

interface AuditRow {
  id: string;
  action: string;
  actorType: string;
  resourceType: string;
  resourceId: string | null;
  outcome: string;
  ipAddress: string | null;
  deviceId: string | null;
  metadataRedacted: Record<string, unknown>;
  createdAt: string;
  actor: { name: string; email: string } | null;
}

export default function AuditPage() {
  const [action, setAction] = useState('');
  const [outcome, setOutcome] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const base = new URLSearchParams({ take: '50', ...(action ? { action } : {}), ...(outcome ? { outcome } : {}) });
  const { data, size, setSize, isLoading } = useSWRInfinite<{ items: AuditRow[]; nextCursor: string | null }>(
    (i, prev) => (i > 0 && !prev?.nextCursor ? null : `/audit?${base}${i > 0 ? `&cursor=${prev!.nextCursor}` : ''}`),
    fetcher,
  );
  const rows = data?.flatMap((d) => d.items) ?? [];
  const hasMore = Boolean(data?.[data.length - 1]?.nextCursor);

  return (
    <>
      <PageHeader
        eyebrow="Rastreabilidade"
        title="Auditoria"
        description="Logins, pareamentos, revogações, tarefas, aprovações e eventos de segurança. Metadados passam por redação de segredos antes de serem gravados."
        actions={
          <>
            <Input placeholder="Filtrar ação (ex.: device.)" value={action} onChange={(e) => setAction(e.target.value)} className="w-56" />
            <Select value={outcome} onChange={(e) => setOutcome(e.target.value)} className="w-36">
              <option value="">Todos</option>
              <option value="success">Sucesso</option>
              <option value="failure">Falha</option>
              <option value="denied">Negado</option>
            </Select>
          </>
        }
      />
      <Card>
        {isLoading && !data ? (
          <Loading />
        ) : rows.length === 0 ? (
          <Empty icon={<ScrollText className="h-7 w-7" />} title="Nenhum registro" />
        ) : (
          <div className="-m-5 divide-y divide-line font-mono text-xs">
            {rows.map((r) => (
              <div key={r.id} className="cursor-pointer px-5 py-2.5 hover:bg-white/[0.02]" onClick={() => setOpen(open === r.id ? null : r.id)}>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="w-36 shrink-0 text-muted">{dateTime(r.createdAt)}</span>
                  <Badge tone={r.outcome === 'success' ? 'neutral' : r.outcome === 'denied' ? 'bad' : 'warn'}>{r.outcome}</Badge>
                  <span className={r.action.startsWith('security') ? 'text-red-300' : 'text-violet-200'}>{r.action}</span>
                  <span className="text-muted">
                    {r.resourceType}
                    {r.resourceId ? `:${r.resourceId.slice(-8)}` : ''}
                  </span>
                  <span className="ml-auto font-sans text-muted">{r.actor ? r.actor.name : r.actorType}</span>
                </div>
                {open === r.id && <pre className="mt-2 overflow-x-auto rounded-lg bg-black/40 p-3 text-[11px] text-zinc-400">{JSON.stringify({ ip: r.ipAddress, deviceId: r.deviceId, metadata: r.metadataRedacted }, null, 2)}</pre>}
              </div>
            ))}
          </div>
        )}
        {hasMore && (
          <div className="mt-8 flex justify-center">
            <Button onClick={() => setSize(size + 1)}>Carregar mais</Button>
          </div>
        )}
      </Card>
    </>
  );
}

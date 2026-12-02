'use client';

import { CheckCircle2, Laptop, ShieldAlert, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import useSWR from 'swr';
import { Button, Card, ErrorBox, Input, Label, PageHeader } from '@/components/ui';
import { api, fetcher } from '@/lib/api';
import { dateTime } from '@/lib/format';

function PairInner() {
  const params = useSearchParams();
  const [code, setCode] = useState(params.get('code') ?? '');
  const [submitted, setSubmitted] = useState(params.get('code') ?? '');
  const [result, setResult] = useState<'approved' | 'denied' | null>(null);
  const [busy, setBusy] = useState<'approve' | 'deny' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const normalized = submitted.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const { data: pending, error: loadError } = useSWR<{ deviceName: string; operatingSystem: string; desktopAgentVersion: string; requestedAt: string; expiresAt: string }>(
    normalized.length === 8 && !result ? `/devices/pairing/${normalized.slice(0, 4)}-${normalized.slice(4)}` : null,
    fetcher,
  );

  const decide = async (approve: boolean) => {
    setBusy(approve ? 'approve' : 'deny');
    setError(null);
    try {
      await api(approve ? '/devices/pair' : '/devices/pairing/deny', { method: 'POST', body: { userCode: `${normalized.slice(0, 4)}-${normalized.slice(4)}` } });
      setResult(approve ? 'approved' : 'denied');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mx-auto max-w-xl">
      <PageHeader eyebrow="Dispositivos" title="Parear computador" description="Confirme que o código exibido no AI Dev Center Desktop é o mesmo abaixo. Só aprove computadores que você controla." />
      <Card>
        {result === 'approved' ? (
          <div className="py-6 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-400" />
            <div className="mt-3 text-lg font-medium">Computador pareado!</div>
            <p className="mt-1 text-sm text-muted">O Desktop Agent vai se conectar em alguns segundos.</p>
            <Link href="/devices">
              <Button className="mt-5" variant="primary">
                Ver dispositivos
              </Button>
            </Link>
          </div>
        ) : result === 'denied' ? (
          <div className="py-6 text-center">
            <XCircle className="mx-auto h-12 w-12 text-red-400" />
            <div className="mt-3 text-lg font-medium">Pareamento recusado</div>
          </div>
        ) : (
          <div className="space-y-5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setSubmitted(code);
              }}
              className="flex items-end gap-2"
            >
              <div className="flex-1">
                <Label>Código de pareamento</Label>
                <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXX-XXXX" className="h-12 text-center font-mono text-xl tracking-[0.3em] uppercase" maxLength={9} />
              </div>
              <Button type="submit" size="lg">
                Verificar
              </Button>
            </form>
            {loadError && <ErrorBox error={loadError} />}
            {pending && (
              <div className="rounded-xl border border-violet-400/20 bg-violet-500/[0.05] p-4">
                <div className="flex items-center gap-3">
                  <Laptop className="h-8 w-8 text-violet-300" />
                  <div>
                    <div className="font-medium">{pending.deviceName}</div>
                    <div className="text-xs text-muted">
                      {pending.operatingSystem} · Desktop Agent v{pending.desktopAgentVersion}
                    </div>
                    <div className="text-xs text-muted">Solicitado em {dateTime(pending.requestedAt)} · expira {dateTime(pending.expiresAt)}</div>
                  </div>
                </div>
                <div className="mt-4 flex items-start gap-2 rounded-lg bg-amber-500/10 p-3 text-xs text-amber-200">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  Ao aprovar, este computador poderá receber tarefas suas do NEXUS e abrir terminais nos diretórios que você autorizar nele.
                </div>
                <ErrorBox error={error} />
                <div className="mt-4 flex gap-2">
                  <Button variant="primary" className="flex-1" loading={busy === 'approve'} onClick={() => decide(true)}>
                    Aprovar pareamento
                  </Button>
                  <Button variant="danger" loading={busy === 'deny'} onClick={() => decide(false)}>
                    Recusar
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

export default function PairPage() {
  return (
    <Suspense>
      <PairInner />
    </Suspense>
  );
}

'use client';

import { Check, Circle, Download } from 'lucide-react';
import Link from 'next/link';
import { useReadiness } from '@/lib/hooks';
import { Button, cn } from './ui';

/** Onboarding (spec 15): orienta até existir pelo menos um agente utilizável. */
export function ReadinessPanel() {
  const { data } = useReadiness();
  if (!data || data.ready) return null;
  const steps = [
    { done: data.steps.paired, title: 'Instalar e parear o Desktop Agent', desc: 'Baixe o AI Dev Center Desktop, informe a URL do servidor e confirme o código aqui no painel.', action: <Link href="/devices"><Button size="sm" icon={<Download className="h-3.5 w-3.5" />}>Como instalar</Button></Link> },
    { done: data.steps.online, title: 'Manter o Desktop Agent aberto', desc: 'Ele conecta seu computador à plataforma (fica na bandeja do sistema).' },
    { done: data.steps.agentInstalled, title: 'Instalar ao menos um agente', desc: 'Claude Code, OpenAI Codex ou Cursor CLI — você escolhe, não precisa de todos.' },
    { done: data.steps.agentUsable, title: 'Autenticar o agente pelo fluxo oficial', desc: 'Ex.: `claude auth login` ou `codex login`. Suas credenciais ficam no seu computador.', action: <Link href="/agents"><Button size="sm">Ver agentes</Button></Link> },
  ];
  return (
    <div className="glass mb-6 overflow-hidden rounded-2xl">
      <div className="border-b border-line bg-gradient-to-r from-violet-500/10 to-cyan-500/5 px-5 py-4">
        <div className="text-sm font-semibold">Vamos deixar tudo pronto</div>
        <div className="text-xs text-muted">As tarefas de IA ficam bloqueadas até existir pelo menos um agente compatível e autenticado.</div>
      </div>
      <ol className="divide-y divide-line">
        {steps.map((s, i) => (
          <li key={i} className="flex items-center gap-4 px-5 py-3.5">
            <div className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-full border', s.done ? 'border-emerald-400/40 bg-emerald-400/15 text-emerald-300' : 'border-line text-muted')}>
              {s.done ? <Check className="h-3.5 w-3.5" /> : <Circle className="h-2.5 w-2.5" />}
            </div>
            <div className="flex-1">
              <div className={cn('text-sm', s.done && 'text-muted line-through')}>{s.title}</div>
              {!s.done && <div className="text-xs text-muted">{s.desc}</div>}
            </div>
            {!s.done && s.action}
          </li>
        ))}
      </ol>
    </div>
  );
}

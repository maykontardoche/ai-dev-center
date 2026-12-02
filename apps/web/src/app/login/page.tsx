'use client';

import { Building2, Cpu, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import useSWR from 'swr';
import { Button, ErrorBox, Input, Label } from '@/components/ui';
import { api, fetcher } from '@/lib/api';

function LoginInner() {
  const params = useSearchParams();
  const router = useRouter();
  const returnTo = params.get('returnTo') ?? '/';
  const { data: providers } = useSWR<{ devLogin: boolean; oidc: boolean; oidcIssuerHost: string | null }>('/auth/providers', fetcher);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(params.get('error'));

  const devLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await api('/auth/dev-login', { method: 'POST', body: { email, name } });
      router.replace(returnTo.startsWith('/') ? returnTo : '/');
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden overflow-hidden border-r border-line p-12 lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -top-40 -left-40 h-[500px] w-[500px] rounded-full bg-violet-600/20 blur-[120px]" />
        <div className="absolute -right-20 -bottom-40 h-[400px] w-[400px] rounded-full bg-cyan-500/10 blur-[120px]" />
        <div className="relative flex items-center gap-3">
          <div className="nexus-orb h-9 w-9 rounded-full" />
          <div className="text-lg font-semibold">AI Dev Center</div>
        </div>
        <div className="relative">
          <h1 className="text-4xl leading-tight font-semibold tracking-tight">
            Orquestre <span className="text-gradient">Claude Code, Codex e Cursor</span>
            <br />
            com segurança corporativa.
          </h1>
          <p className="mt-4 max-w-md text-muted">O NEXUS planeja, distribui e revisa o trabalho entre os agentes de IA instalados no seu próprio computador.</p>
          <div className="mt-10 grid max-w-md gap-4">
            {[
              { icon: Cpu, t: 'Execução local', d: 'Os agentes rodam na sua máquina. O servidor só coordena.' },
              { icon: KeyRound, t: 'Credenciais suas', d: 'Tokens de IA nunca saem do seu computador.' },
              { icon: ShieldCheck, t: 'Aprovação humana', d: 'Operações críticas exigem sua confirmação.' },
            ].map(({ icon: Icon, t, d }) => (
              <div key={t} className="flex gap-3">
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-white/5">
                  <Icon className="h-4 w-4 text-violet-300" />
                </div>
                <div>
                  <div className="text-sm font-medium">{t}</div>
                  <div className="text-xs text-muted">{d}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="relative text-xs text-muted">Plataforma interna · uso restrito a colaboradores</div>
      </div>

      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <div className="nexus-orb mb-4 h-10 w-10 rounded-full" />
          </div>
          <h2 className="text-2xl font-semibold">Entrar</h2>
          <p className="mt-1 text-sm text-muted">Use sua identidade corporativa.</p>
          <div className="mt-8 space-y-4">
            <ErrorBox error={error} />
            {providers?.oidc && (
              <a href={`/api/v1/auth/oidc/login?returnTo=${encodeURIComponent(returnTo)}`} className="block">
                <Button variant="primary" size="lg" className="w-full" icon={<Building2 className="h-4 w-4" />} type="button">
                  Entrar com conta corporativa
                </Button>
                <div className="mt-1.5 text-center text-[11px] text-muted">via {providers.oidcIssuerHost}</div>
              </a>
            )}
            {providers?.devLogin && (
              <form onSubmit={devLogin} className="glass space-y-3 rounded-xl p-4">
                <div className="flex items-center gap-2 text-xs font-medium text-amber-300">
                  <Lock className="h-3.5 w-3.5" /> Login de desenvolvimento (desabilitado em produção)
                </div>
                <div>
                  <Label>Nome</Label>
                  <Input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} placeholder="Seu nome" />
                </div>
                <div>
                  <Label>E-mail corporativo</Label>
                  <Input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@empresa.com.br" />
                </div>
                <Button variant={providers.oidc ? 'secondary' : 'primary'} className="w-full" loading={loading} type="submit">
                  Entrar
                </Button>
              </form>
            )}
            {providers && !providers.oidc && !providers.devLogin && (
              <div className="rounded-lg border border-line p-4 text-sm text-muted">Nenhum provedor de identidade configurado. Defina OIDC_ISSUER/OIDC_CLIENT_ID na API.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginInner />
    </Suspense>
  );
}

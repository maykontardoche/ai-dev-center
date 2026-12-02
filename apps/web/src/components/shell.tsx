'use client';

import {
  Activity,
  Bell,
  Bot,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  FolderGit2,
  History,
  LayoutDashboard,
  LogOut,
  Monitor,
  Radio,
  ScrollText,
  Settings,
  Shield,
  SquareTerminal,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import useSWR from 'swr';
import { WebEvents } from '@adc/contracts';
import { api, fetcher } from '@/lib/api';
import { useMe } from '@/lib/hooks';
import { getSoundPrefs, installSoundUnlock, playSound, setSoundPrefs } from '@/lib/sounds';
import { RealtimeProvider, useRealtime, useSocketEvent } from '@/lib/realtime';
import { cn, Dot } from './ui';

const NAV = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/nexus', label: 'NEXUS', icon: Sparkles, highlight: true },
  { href: '/live', label: 'Ao vivo', icon: Radio, badge: 'live' },
  { href: '/approvals', label: 'Aprovações', icon: ClipboardCheck, badge: 'approvals' },
  { href: '/projects', label: 'Projetos', icon: FolderGit2 },
  { href: '/terminal', label: 'Terminal', icon: SquareTerminal },
  { href: '/agents', label: 'Agentes', icon: Bot },
  { href: '/devices', label: 'Dispositivos', icon: Monitor },
  { href: '/history', label: 'Histórico', icon: History },
  { href: '/settings', label: 'Configurações', icon: Settings },
] as const;

const ADMIN_NAV = [
  { href: '/admin', label: 'Administração', icon: Shield },
  { href: '/admin/audit', label: 'Auditoria', icon: ScrollText },
] as const;

interface Toast {
  id: string;
  level: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message: string;
  link?: string;
}

function Toasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const router = useRouter();
  useSocketEvent<Omit<Toast, 'id'>>(WebEvents.notification, (n) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t.slice(-3), { ...n, id }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 7000);
  });
  return (
    <div className="fixed right-4 bottom-4 z-50 flex w-80 flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          onClick={() => t.link && router.push(t.link)}
          className={cn(
            'glass cursor-pointer rounded-xl border-l-2 p-3 shadow-2xl',
            t.level === 'success' && 'border-l-emerald-400',
            t.level === 'warning' && 'border-l-amber-400',
            t.level === 'error' && 'border-l-red-400',
            t.level === 'info' && 'border-l-violet-400',
          )}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="text-sm font-medium">{t.title}</div>
            <button onClick={(e) => (e.stopPropagation(), setToasts((x) => x.filter((y) => y.id !== t.id)))} className="text-muted hover:text-fg">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-0.5 line-clamp-2 text-xs text-muted">{t.message}</div>
        </div>
      ))}
    </div>
  );
}

/** Alertas sonoros: aprovação pendente, decisões, conclusão e falhas. */
function SoundEvents() {
  useEffect(() => installSoundUnlock(), []);
  useSocketEvent(WebEvents.approvalRequested, () => playSound('attention'));
  useSocketEvent<{ level: string; title: string }>(WebEvents.notification, (n) => {
    if (n.level === 'success') playSound(/missão/i.test(n.title) ? 'done' : 'success');
    else if (n.level === 'error') playSound('error');
    else if (n.level === 'warning' && /confirme/i.test(n.title)) playSound('attention');
  });
  useSocketEvent<{ events: Array<{ kind: string; text: string }> }>(WebEvents.taskEvent, (p) => {
    if (p.events.some((e) => e.kind === 'tool' && e.text.startsWith('Delegou para'))) playSound('delegate');
  });
  return null;
}

function SoundToggle() {
  const [enabled, setEnabled] = useState(true);
  useEffect(() => {
    const sync = () => setEnabled(getSoundPrefs().enabled);
    sync();
    window.addEventListener('adc-sound-prefs', sync);
    return () => window.removeEventListener('adc-sound-prefs', sync);
  }, []);
  return (
    <button
      title={enabled ? 'Sons ligados (clique para silenciar)' : 'Sons desligados (clique para ligar)'}
      className="rounded-lg p-2 text-muted hover:bg-white/5 hover:text-fg"
      onClick={() => {
        setSoundPrefs({ enabled: !enabled });
        if (!enabled) playSound('success', true);
      }}
    >
      {enabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
    </button>
  );
}

function NotificationsBell() {
  const { data, mutate } = useSWR<Array<{ id: string; title: string; message: string; level: string; link: string | null; readAt: string | null; createdAt: string }>>('/notifications', fetcher);
  const [open, setOpen] = useState(false);
  const unread = data?.filter((n) => !n.readAt).length ?? 0;
  return (
    <div className="relative">
      <button onClick={() => setOpen(!open)} className="relative rounded-lg p-2 text-muted hover:bg-white/5 hover:text-fg">
        <Bell className="h-4 w-4" />
        {unread > 0 && <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-violet-400" />}
      </button>
      {open && (
        <div className="glass absolute right-0 z-40 mt-2 w-96 overflow-hidden rounded-xl bg-panel shadow-2xl">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5 text-sm font-medium">
            Notificações
            {unread > 0 && (
              <button
                className="text-xs text-accent hover:underline"
                onClick={async () => {
                  await api('/notifications/read-all', { method: 'POST' });
                  void mutate();
                }}
              >
                Marcar todas como lidas
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {(data ?? []).length === 0 && <div className="p-6 text-center text-xs text-muted">Nada por aqui.</div>}
            {(data ?? []).map((n) => (
              <Link key={n.id} href={n.link ?? '#'} onClick={() => setOpen(false)} className={cn('block border-b border-line/60 px-4 py-2.5 hover:bg-white/[0.03]', !n.readAt && 'bg-violet-500/[0.04]')}>
                <div className="flex items-center gap-2 text-sm">
                  <Dot tone={n.level === 'success' ? 'ok' : n.level === 'error' ? 'bad' : n.level === 'warning' ? 'warn' : 'accent'} />
                  {n.title}
                </div>
                <div className="mt-0.5 line-clamp-1 pl-4 text-xs text-muted">{n.message}</div>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { data: me, error } = useMe();
  const { connected } = useRealtime();
  const { data: approvals } = useSWR<unknown[]>('/approvals?status=PENDING', fetcher);
  const { data: running } = useSWR<Array<{ status: string }>>('/missions?take=20', fetcher, { refreshInterval: 10_000 });
  const liveCount = (running ?? []).filter((m) => ['PLANNING', 'RUNNING', 'AWAITING_APPROVAL', 'AWAITING_PLAN_APPROVAL'].includes(m.status)).length;
  const { data: readiness } = useSWR<{ ready: boolean }>('/agents/readiness', fetcher, { refreshInterval: 20_000 });

  useEffect(() => {
    if (error && (error as { status?: number }).status === 401) router.replace(`/login?returnTo=${encodeURIComponent(pathname)}`);
  }, [error, pathname, router]);

  if (!me) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="nexus-orb h-10 w-10 animate-pulse rounded-full" />
      </div>
    );
  }

  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(href + '/'));
  const nav = [...NAV, ...(me.role === 'ADMIN' || me.role === 'AUDITOR' ? ADMIN_NAV.filter((n) => me.role === 'ADMIN' || n.href === '/admin/audit') : [])];

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-line bg-black/20 px-3 py-4 lg:flex">
        <Link href="/" className="mb-6 flex items-center gap-2.5 px-2">
          <div className="nexus-orb h-7 w-7 rounded-full" />
          <div>
            <div className="text-sm font-semibold leading-tight">AI Dev Center</div>
            <div className="text-[10px] uppercase tracking-[0.2em] text-muted">powered by NEXUS</div>
          </div>
        </Link>
        <nav className="flex flex-1 flex-col gap-0.5">
          {nav.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.href);
            const count = 'badge' in item ? (item.badge === 'approvals' ? approvals?.length ?? 0 : item.badge === 'live' ? liveCount : 0) : 0;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'group flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition',
                  active ? 'bg-white/[0.07] text-fg' : 'text-muted hover:bg-white/[0.04] hover:text-fg',
                )}
              >
                <Icon className={cn('h-4 w-4', 'highlight' in item && item.highlight && 'text-violet-300')} />
                <span className="flex-1">{item.label}</span>
                {count > 0 &&
                  ('badge' in item && item.badge === 'live' ? (
                    <span className="flex items-center gap-1 rounded-full bg-red-500/20 px-1.5 text-[10px] font-semibold text-red-300">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-400" />
                      {count}
                    </span>
                  ) : (
                    <span className="rounded-full bg-amber-400/20 px-1.5 text-[10px] font-semibold text-amber-300">{count}</span>
                  ))}
                {active && <ChevronRight className="h-3 w-3 opacity-50" />}
              </Link>
            );
          })}
        </nav>
        <div className="mt-4 rounded-xl border border-line bg-white/[0.02] p-3">
          <div className="flex items-center gap-2 text-xs">
            <Dot tone={readiness?.ready ? 'ok' : 'warn'} pulse={readiness?.ready} />
            <span className="text-muted">{readiness?.ready ? 'Agentes prontos' : 'Configuração pendente'}</span>
          </div>
          <div className="mt-1.5 flex items-center gap-2 text-xs">
            <Activity className={cn('h-3 w-3', connected ? 'text-emerald-400' : 'text-zinc-500')} />
            <span className="text-muted">{connected ? 'Tempo real ativo' : 'Reconectando…'}</span>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-[#06070b]/80 px-6 backdrop-blur">
          <div className="flex items-center gap-2 text-xs text-muted lg:hidden">
            <div className="nexus-orb h-5 w-5 rounded-full" /> AI Dev Center
          </div>
          <div className="hidden items-center gap-2 text-xs text-muted lg:flex">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
            Execução 100% local · credenciais nunca saem do seu computador
          </div>
          <div className="flex items-center gap-2">
            <SoundToggle />
            <NotificationsBell />
            <div className="flex items-center gap-2.5 rounded-lg border border-line px-2.5 py-1.5">
              <div className="flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-cyan-400 text-[11px] font-semibold">{me.name.slice(0, 1).toUpperCase()}</div>
              <div className="hidden text-xs sm:block">
                <div className="font-medium leading-tight">{me.name}</div>
                <div className="text-[10px] text-muted">{me.role === 'ADMIN' ? 'Administrador' : me.role === 'AUDITOR' ? 'Auditor' : 'Desenvolvedor'}</div>
              </div>
              <button
                title="Sair"
                className="ml-1 text-muted hover:text-fg"
                onClick={async () => {
                  await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
                  window.location.href = '/login';
                }}
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </header>
        <nav className="flex gap-1 overflow-x-auto border-b border-line px-4 py-2 lg:hidden">
          {nav.map((item) => (
            <Link key={item.href} href={item.href} className={cn('whitespace-nowrap rounded-md px-2.5 py-1 text-xs', isActive(item.href) ? 'bg-white/10 text-fg' : 'text-muted')}>
              {item.label}
            </Link>
          ))}
        </nav>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">{children}</main>
      </div>
      <Toasts />
      <SoundEvents />
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <RealtimeProvider>
      <Frame>{children}</Frame>
    </RealtimeProvider>
  );
}

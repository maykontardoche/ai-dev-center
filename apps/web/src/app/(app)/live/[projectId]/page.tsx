'use client';

import { ArrowLeft, ExternalLink, FolderGit2, Radio, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import useSWR from 'swr';
import type { MissionStatus } from '@adc/contracts';
import { CommandCenter } from '@/components/command-center';
import { MissionStatusBadge } from '@/components/status';
import { Button, cn, Empty, Loading } from '@/components/ui';
import { fetcher } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { useLiveProjects } from '@/lib/live';
import { useMissionLive } from '@/lib/mission-live';

function LiveMission({ id }: { id: string }) {
  const { mission, events } = useMissionLive(id);
  if (!mission) return <Loading />;
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
        <h2 className="min-w-0 flex-1 truncate text-lg font-semibold">{mission.title}</h2>
        <MissionStatusBadge status={mission.status} />
        <span className="text-xs text-muted">iniciada {timeAgo(mission.createdAt)}</span>
        <Link href={`/missions/${id}`}>
          <Button size="sm" icon={<ExternalLink className="h-3.5 w-3.5" />}>
            Detalhes da missão
          </Button>
        </Link>
      </div>
      <CommandCenter mission={mission} events={events} />
    </section>
  );
}

/** Ao vivo de UM projeto: orquestrador + cada IA da equipe transmitindo em tempo real. */
export default function LiveProjectPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { projects, missions } = useLiveProjects();
  const project = projects.find((p) => p.id === projectId);
  const { data: recent } = useSWR<Array<{ id: string; title: string; status: MissionStatus; createdAt: string; project: { name: string } }>>(
    `/missions?projectId=${projectId}&take=5`,
    fetcher,
  );
  const name = project?.name ?? recent?.[0]?.project.name ?? 'Projeto';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/live" className="flex items-center gap-1.5 text-xs text-muted hover:text-fg">
          <ArrowLeft className="h-3.5 w-3.5" /> Todos os projetos
        </Link>
        {projects.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {projects.map((p) => (
              <Link
                key={p.id}
                href={`/live/${p.id}`}
                className={cn('flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs', p.id === projectId ? 'border-violet-400/50 bg-violet-500/15 text-fg' : 'border-line text-muted hover:text-fg')}
              >
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-400" /> {p.name}
              </Link>
            ))}
          </div>
        )}
      </div>

      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-white/5">
          <FolderGit2 className="h-5 w-5 text-violet-300" />
        </div>
        <div>
          <div className="flex items-center gap-2 text-[11px] font-semibold tracking-[0.18em] text-red-300 uppercase">
            <Radio className="h-3.5 w-3.5" /> Ao vivo
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">{name}</h1>
        </div>
        <Link href={`/nexus?project=${projectId}`} className="ml-auto">
          <Button variant="primary" icon={<Sparkles className="h-4 w-4" />}>
            Nova missão neste projeto
          </Button>
        </Link>
      </div>

      {!missions ? (
        <Loading />
      ) : !project ? (
        <Empty icon={<Radio className="h-7 w-7" />} title="Nenhuma IA trabalhando neste projeto agora">
          {recent?.length ? (
            <span>
              Última missão:{' '}
              <Link className="text-accent hover:underline" href={`/missions/${recent[0].id}`}>
                {recent[0].title}
              </Link>{' '}
              ({timeAgo(recent[0].createdAt)}).
            </span>
          ) : (
            'Lance uma missão para ver a equipe trabalhando aqui.'
          )}
        </Empty>
      ) : (
        <div className="space-y-10">
          {project.missions.map((m) => (
            <LiveMission key={m.id} id={m.id} />
          ))}
        </div>
      )}
    </div>
  );
}

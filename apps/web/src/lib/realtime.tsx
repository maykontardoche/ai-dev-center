'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { io, type Socket } from 'socket.io-client';
import { useSWRConfig } from 'swr';
import { WebEvents, WS_NAMESPACE_WEB } from '@adc/contracts';
import { API_URL } from './api';

interface Ctx {
  socket: Socket | null;
  connected: boolean;
}

const RealtimeContext = createContext<Ctx>({ socket: null, connected: false });

/** Quais chaves SWR revalidar para cada evento do servidor. */
const INVALIDATIONS: Record<string, (key: string) => boolean> = {
  [WebEvents.deviceStatus]: (k) => /^\/(devices|dashboard|agents|projects|admin\/devices)/.test(k),
  [WebEvents.agentsUpdated]: (k) => /^\/(devices|dashboard|agents)/.test(k),
  [WebEvents.projectsUpdated]: (k) => /^\/(projects|dashboard)/.test(k),
  [WebEvents.missionUpdated]: (k) => /^\/(missions|dashboard|tasks|approvals)/.test(k),
  [WebEvents.taskUpdated]: (k) => /^\/(missions|dashboard|tasks)/.test(k),
  [WebEvents.approvalRequested]: (k) => /^\/(approvals|dashboard|missions)/.test(k),
  [WebEvents.approvalDecided]: (k) => /^\/(approvals|dashboard|missions)/.test(k),
  [WebEvents.sessionClosed]: (k) => /^\/(sessions|dashboard)/.test(k),
  [WebEvents.notification]: (k) => /^\/notifications/.test(k),
};

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const { mutate } = useSWRConfig();
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const s = io(`${API_URL}${WS_NAMESPACE_WEB}`, { withCredentials: true, transports: ['websocket'] });
    setSocket(s);
    s.on('connect', () => setConnected(true));
    s.on('disconnect', () => setConnected(false));
    for (const [event, match] of Object.entries(INVALIDATIONS)) {
      s.on(event, () => {
        // debounce por evento para não martelar a API durante execuções intensas
        const t = timers.current.get(event);
        if (t) clearTimeout(t);
        timers.current.set(
          event,
          setTimeout(() => void mutate((key) => typeof key === 'string' && match(key)), 250),
        );
      });
    }
    return () => {
      s.disconnect();
    };
  }, [mutate]);

  return <RealtimeContext.Provider value={{ socket, connected }}>{children}</RealtimeContext.Provider>;
}

export function useRealtime() {
  return useContext(RealtimeContext);
}

export function useSocketEvent<T>(event: string, handler: (payload: T) => void) {
  const { socket } = useRealtime();
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!socket) return;
    const h = (p: T) => ref.current(p);
    socket.on(event, h);
    return () => {
      socket.off(event, h);
    };
  }, [socket, event]);
}

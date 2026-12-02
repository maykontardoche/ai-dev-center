'use client';

import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef } from 'react';
import { WebClientEvents, WebEvents } from '@adc/contracts';
import { useRealtime } from '@/lib/realtime';

/** Terminal xterm.js ligado a uma sessão PTY que roda no computador do usuário. */
export function XtermView({ sessionId, onClosed }: { sessionId: string; onClosed?: (code: number | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const { socket } = useRealtime();

  useEffect(() => {
    if (!socket || !ref.current) return;
    let disposed = false;
    let cleanup = () => {};
    (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')]);
      if (disposed || !ref.current) return;
      const term = new Terminal({
        cursorBlink: true,
        fontFamily: '"JetBrains Mono", "Cascadia Code", Consolas, monospace',
        fontSize: 13,
        lineHeight: 1.2,
        allowProposedApi: false,
        theme: { background: '#05060a', foreground: '#e7eaf2', cursor: '#8b7bff', selectionBackground: '#8b7bff55', black: '#1d2230', brightBlack: '#4b5468', blue: '#7aa2ff', cyan: '#22d3ee', green: '#34d399', magenta: '#b794ff', red: '#f87171', yellow: '#fbbf24' },
        scrollback: 5000,
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(ref.current);
      fit.fit();

      const onOutput = (p: { sessionId: string; data: string; replay?: boolean }) => {
        if (p.sessionId !== sessionId) return;
        if (p.replay) term.reset();
        term.write(p.data);
      };
      const onClosedEvt = (p: { sessionId: string; exitCode: number | null }) => {
        if (p.sessionId !== sessionId) return;
        term.write(`\r\n\x1b[90m[sessão encerrada${p.exitCode != null ? ` — código ${p.exitCode}` : ''}]\x1b[0m\r\n`);
        onClosed?.(p.exitCode);
      };
      socket.on(WebEvents.sessionOutput, onOutput);
      socket.on(WebEvents.sessionClosed, onClosedEvt);
      const input = term.onData((data) => socket.emit(WebClientEvents.sessionInput, { sessionId, data }));
      const resize = () => {
        fit.fit();
        socket.emit(WebClientEvents.sessionResize, { sessionId, cols: term.cols, rows: term.rows });
      };
      const ro = new ResizeObserver(resize);
      ro.observe(ref.current);
      // Reanexa: o Desktop Agent reenvia o buffer recente do processo local.
      socket.emit(WebClientEvents.sessionAttach, { sessionId });
      resize();
      term.focus();

      cleanup = () => {
        ro.disconnect();
        input.dispose();
        socket.off(WebEvents.sessionOutput, onOutput);
        socket.off(WebEvents.sessionClosed, onClosedEvt);
        term.dispose();
      };
    })();
    return () => {
      disposed = true;
      cleanup();
    };
  }, [socket, sessionId, onClosed]);

  return <div ref={ref} className="h-full w-full" />;
}

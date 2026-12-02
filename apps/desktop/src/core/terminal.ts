import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { type AgentType, SHELL_PROFILE_LABELS, type SessionOpen, type ShellProfile } from '@adc/contracts';
import { which } from '@adc/agent-core';
import { assertAuthorizableRoot } from '@adc/security';
import type { AgentRegistry } from './agents';
import type { LocalLogger } from './logger';
import type { LocalProject } from './store';

type IPty = import('@lydell/node-pty').IPty;

const BUFFER_LIMIT = 200_000;
const isWindows = process.platform === 'win32';

export interface TerminalView {
  sessionId: string;
  projectId: string;
  projectName: string;
  shell: ShellProfile;
  label: string;
  origin: 'remote' | 'local';
  pid: number;
  startedAt: string;
}

interface PtySession extends TerminalView {
  pty: IPty;
  buffer: string;
}

const AGENT_BINARIES: Partial<Record<ShellProfile, { agent: AgentType; bin: string }>> = {
  'claude-code': { agent: 'claude-code', bin: 'claude' },
  codex: { agent: 'codex', bin: 'codex' },
  copilot: { agent: 'copilot', bin: 'copilot' },
  gemini: { agent: 'gemini', bin: 'gemini' },
  cursor: { agent: 'cursor', bin: 'cursor-agent' },
};

/**
 * Terminais reais via node-pty (ConPTY no Windows). Associados a usuário, dispositivo,
 * projeto e sessão (spec 7). Comandos de shell são resolvidos LOCALMENTE a partir de um
 * perfil fixo — o servidor nunca define o executável nem argumentos.
 * Sessões sobrevivem à queda de rede enquanto o app estiver aberto (spec 18).
 */
export class TerminalManager extends EventEmitter {
  private readonly sessions = new Map<string, PtySession>();
  private ptyModule: typeof import('@lydell/node-pty') | null = null;

  constructor(
    private readonly registry: AgentRegistry,
    private readonly logger: LocalLogger,
  ) {
    super();
  }

  private loadPty() {
    if (!this.ptyModule) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      this.ptyModule = require('@lydell/node-pty') as typeof import('@lydell/node-pty');
    }
    return this.ptyModule;
  }

  private resolveShell(profile: ShellProfile): { file: string; args: string[] } {
    const agent = AGENT_BINARIES[profile];
    if (agent) {
      if (!this.registry.report(agent.agent) || this.registry.report(agent.agent)?.installStatus === 'NOT_INSTALLED') {
        throw new Error(`${SHELL_PROFILE_LABELS[profile]} não está instalado neste computador.`);
      }
      if (isWindows) return { file: 'powershell.exe', args: ['-NoLogo', '-NoExit', '-Command', agent.bin] };
      const bin = which(agent.bin);
      if (!bin) throw new Error(`${agent.bin} não encontrado no PATH.`);
      return { file: bin, args: [] };
    }
    switch (profile) {
      case 'powershell':
        if (!isWindows) throw new Error('Perfil disponível apenas no Windows.');
        return { file: 'powershell.exe', args: ['-NoLogo'] };
      case 'pwsh': {
        const bin = which('pwsh');
        if (!bin) throw new Error('PowerShell 7 (pwsh) não encontrado.');
        return { file: bin, args: ['-NoLogo'] };
      }
      case 'cmd':
        if (!isWindows) throw new Error('Perfil disponível apenas no Windows.');
        return { file: process.env.ComSpec || 'cmd.exe', args: [] };
      case 'git-bash': {
        const candidates = [path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe'), path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Git', 'bin', 'bash.exe')];
        const bin = candidates.find((c) => fs.existsSync(c));
        if (!bin) throw new Error('Git Bash não encontrado.');
        return { file: bin, args: ['--login', '-i'] };
      }
      case 'bash':
      case 'zsh': {
        const bin = which(profile);
        if (!bin) throw new Error(`${profile} não encontrado.`);
        return { file: bin, args: ['-l'] };
      }
      default:
        throw new Error('Perfil de terminal desconhecido.');
    }
  }

  open(req: SessionOpen, project: LocalProject, origin: 'remote' | 'local'): TerminalView {
    if (this.sessions.has(req.sessionId)) return this.view(this.sessions.get(req.sessionId)!);
    const cwd = assertAuthorizableRoot(project.path);
    const { file, args } = this.resolveShell(req.shell);
    const pty = this.loadPty().spawn(file, args, {
      name: 'xterm-256color',
      cols: req.cols,
      rows: req.rows,
      cwd,
      env: { ...process.env, TERM: 'xterm-256color', ADC_SESSION: req.sessionId } as Record<string, string>,
    });
    const session: PtySession = {
      sessionId: req.sessionId,
      projectId: project.id,
      projectName: project.name,
      shell: req.shell,
      label: SHELL_PROFILE_LABELS[req.shell],
      origin,
      pid: pty.pid,
      startedAt: new Date().toISOString(),
      pty,
      buffer: '',
    };
    pty.onData((data) => {
      session.buffer += data;
      if (session.buffer.length > BUFFER_LIMIT) session.buffer = session.buffer.slice(-BUFFER_LIMIT);
      this.emit('data', req.sessionId, data);
    });
    pty.onExit(({ exitCode }) => {
      this.sessions.delete(req.sessionId);
      this.logger.info('Sessão de terminal encerrada', { sessionId: req.sessionId, exitCode });
      this.emit('exit', req.sessionId, exitCode);
      this.emit('changed');
    });
    this.sessions.set(req.sessionId, session);
    this.logger.info('Sessão de terminal aberta', { sessionId: req.sessionId, shell: req.shell, origin, project: project.name });
    this.emit('changed');
    return this.view(session);
  }

  private view(s: PtySession): TerminalView {
    const { pty: _pty, buffer: _buffer, ...view } = s;
    return view;
  }

  list(): TerminalView[] {
    return [...this.sessions.values()].map((s) => this.view(s));
  }

  ids(): string[] {
    return [...this.sessions.keys()];
  }

  write(sessionId: string, data: string) {
    this.sessions.get(sessionId)?.pty.write(data);
  }

  resize(sessionId: string, cols: number, rows: number) {
    try {
      this.sessions.get(sessionId)?.pty.resize(cols, rows);
    } catch {
      /* processo encerrando */
    }
  }

  buffer(sessionId: string): string | null {
    return this.sessions.get(sessionId)?.buffer ?? null;
  }

  close(sessionId: string) {
    const s = this.sessions.get(sessionId);
    if (!s) return;
    try {
      s.pty.kill();
    } catch {
      /* já encerrado */
    }
  }

  closeAll(): string[] {
    const ids = this.ids();
    for (const id of ids) this.close(id);
    return ids;
  }
}

import { randomUUID } from 'node:crypto';
import type { AgentCapabilities, AgentEvent, AgentInstallationReport, AgentType } from '@adc/contracts';
import { redactSecrets, truncateMiddle } from '@adc/security';
import {
  type AgentAdapter,
  type AgentRun,
  type AuthenticationInfo,
  type HeadlessRunOptions,
  type HeadlessRunResult,
  type InteractiveCommand,
  NO_CAPABILITIES,
  UnsupportedOperationError,
} from './adapter';
import { execCapture, killProcessTree, onLines, spawnAgentProcess } from './process';
import { isOutdated, parseVersion } from './version';

export interface ProbeCache {
  binary: string | null;
  version: string | null;
  helpText: string;
  probedAt: number;
}

export interface StreamParser {
  /** Processa uma linha de stdout; emite eventos normalizados. */
  onLine(line: string): void;
  /** Resultado final reunido a partir dos eventos. */
  finish(exitCode: number | null): Omit<HeadlessRunResult, 'durationMs' | 'exitCode'>;
}

export interface HeadlessInvocation {
  command: string;
  args: string[];
  stdin?: string;
  cleanup?: () => void;
  parser: StreamParser;
}

const PROBE_TTL_MS = 60_000;

/**
 * Base comum: detecção por PATH, cache de sondagem (`--help`) para declarar capacidades
 * reais, controle de sessões, timeout, redação de segredos e encerramento de árvore de processos.
 */
export abstract class BaseCliAdapter implements AgentAdapter {
  abstract readonly id: AgentType;
  abstract readonly displayName: string;
  abstract readonly minimumVersion: string | null;
  abstract readonly docsUrl: string;
  abstract readonly installHint: string;
  abstract readonly loginHint: string;

  protected probeCache: ProbeCache | null = null;
  private readonly runs = new Map<string, AgentRun>();

  protected abstract findBinary(): string | null;
  protected abstract helpArgs(): string[];
  protected abstract computeCapabilities(probe: ProbeCache): AgentCapabilities;
  protected abstract buildHeadless(binary: string, opts: HeadlessRunOptions, emit: (e: AgentEvent) => void): HeadlessInvocation;
  abstract getAuthenticationStatus(): Promise<AuthenticationInfo>;

  protected async probe(force = false): Promise<ProbeCache> {
    if (!force && this.probeCache && Date.now() - this.probeCache.probedAt < PROBE_TTL_MS) return this.probeCache;
    const binary = this.findBinary();
    if (!binary) {
      this.probeCache = { binary: null, version: null, helpText: '', probedAt: Date.now() };
      return this.probeCache;
    }
    const [ver, help] = await Promise.all([
      execCapture(binary, ['--version'], { timeoutMs: 15_000 }),
      execCapture(binary, this.helpArgs(), { timeoutMs: 15_000 }),
    ]);
    this.probeCache = {
      binary,
      version: parseVersion(ver.stdout || ver.stderr),
      helpText: `${help.stdout}\n${help.stderr}`,
      probedAt: Date.now(),
    };
    return this.probeCache;
  }

  async getVersion(): Promise<string | null> {
    return (await this.probe()).version;
  }

  async getCapabilities(): Promise<AgentCapabilities> {
    const probe = await this.probe();
    if (!probe.binary) return { ...NO_CAPABILITIES, notes: ['Ferramenta não encontrada no PATH.'] };
    return this.computeCapabilities(probe);
  }

  /** Componentes adicionais (ex.: Cursor Desktop). */
  protected async extraComponents(): Promise<AgentInstallationReport['components']> {
    return [];
  }

  async detectInstallation(): Promise<AgentInstallationReport> {
    const detectedAt = new Date().toISOString();
    try {
      const probe = await this.probe(true);
      const components = await this.extraComponents();
      if (!probe.binary) {
        return {
          agentType: this.id,
          installStatus: 'NOT_INSTALLED',
          version: null,
          minimumVersion: this.minimumVersion,
          authStatus: 'UNKNOWN',
          authMethod: 'unknown',
          capabilities: { ...NO_CAPABILITIES, notes: [this.installHint] },
          components,
          busy: this.activeRunCount() > 0,
          error: null,
          detectedAt,
        };
      }
      const [capabilities, auth] = await Promise.all([this.computeCapabilities(probe), this.getAuthenticationStatus()]);
      return {
        agentType: this.id,
        installStatus: isOutdated(probe.version, this.minimumVersion) ? 'OUTDATED' : 'INSTALLED',
        version: probe.version,
        minimumVersion: this.minimumVersion,
        authStatus: auth.status,
        authMethod: auth.method,
        capabilities: {
          ...capabilities,
          notes: [...capabilities.notes, ...(auth.detail ? [auth.detail] : [])],
        },
        components,
        busy: this.activeRunCount() > 0,
        error: null,
        detectedAt,
      };
    } catch (err) {
      return {
        agentType: this.id,
        installStatus: 'NOT_INSTALLED',
        version: null,
        minimumVersion: this.minimumVersion,
        authStatus: 'UNKNOWN',
        authMethod: 'unknown',
        capabilities: NO_CAPABILITIES,
        components: [],
        busy: false,
        error: redactSecrets(String(err instanceof Error ? err.message : err)).slice(0, 500),
        detectedAt,
      };
    }
  }

  async getInteractiveCommand(): Promise<InteractiveCommand | null> {
    const probe = await this.probe();
    if (!probe.binary) return null;
    const caps = this.computeCapabilities(probe);
    return caps.interactiveSession ? { command: probe.binary, args: [] } : null;
  }

  activeRunCount(): number {
    return [...this.runs.values()].filter((r) => r.status() === 'running').length;
  }

  async startSession(opts: HeadlessRunOptions): Promise<AgentRun> {
    const probe = await this.probe();
    if (!probe.binary) throw new UnsupportedOperationError(this.displayName, 'startSession (não instalado)');
    const caps = this.computeCapabilities(probe);
    if (!caps.headlessExecution) throw new UnsupportedOperationError(this.displayName, 'execução automatizada');
    if (opts.permission === 'read-only' && !caps.readOnlyMode) {
      throw new UnsupportedOperationError(this.displayName, 'modo somente leitura garantido');
    }
    if (opts.permission === 'workspace-write' && !caps.workspaceWrite) {
      throw new UnsupportedOperationError(this.displayName, 'escrita no workspace');
    }

    const id = randomUUID();
    const startedAt = new Date();
    const emit = (e: AgentEvent) => {
      opts.onEvent({ ...e, text: truncateMiddle(redactSecrets(e.text), 8000) });
    };
    const invocation = this.buildHeadless(probe.binary, opts, emit);
    const { child, pid } = spawnAgentProcess(invocation.command, invocation.args, {
      cwd: opts.cwd,
      env: opts.env,
      stdin: invocation.stdin,
    });

    let exited = false;
    let stopReason: string | null = null;
    let stderrTail = '';

    onLines(child.stdout, (line) => {
      try {
        invocation.parser.onLine(line);
      } catch (err) {
        emit({ ts: new Date().toISOString(), kind: 'raw', text: line.slice(0, 2000), meta: { parseError: String(err) } });
      }
    });
    onLines(child.stderr, (line) => {
      stderrTail = (stderrTail + '\n' + line).slice(-4000);
      emit({ ts: new Date().toISOString(), kind: 'stderr', text: line.slice(0, 2000) });
    });

    const timeout = setTimeout(() => {
      stopReason = `Tempo limite de ${opts.timeoutSec}s excedido`;
      killProcessTree(pid);
    }, opts.timeoutSec * 1000);

    const done = new Promise<HeadlessRunResult>((resolve) => {
      const finalize = (code: number | null, spawnError?: string) => {
        if (exited) return;
        exited = true;
        clearTimeout(timeout);
        invocation.cleanup?.();
        this.runs.delete(id);
        const partial = invocation.parser.finish(code);
        const isError = Boolean(spawnError || stopReason || code !== 0 || partial.isError);
        resolve({
          ...partial,
          exitCode: code,
          durationMs: Date.now() - startedAt.getTime(),
          isError,
          errorMessage: spawnError ?? stopReason ?? partial.errorMessage ?? (code !== 0 ? redactSecrets(stderrTail.trim()).slice(-1500) || `Processo terminou com código ${code}` : undefined),
        });
      };
      child.on('error', (err) => finalize(null, `Falha ao iniciar ${this.displayName}: ${err.message}`));
      child.on('close', (code) => finalize(code));
    });

    const run: AgentRun = {
      id,
      pid,
      startedAt,
      done,
      status: () => (exited ? 'exited' : 'running'),
      stop: async (reason?: string) => {
        stopReason = reason ?? 'Interrompido pelo usuário';
        killProcessTree(pid);
        await Promise.race([done, new Promise((r) => setTimeout(r, 5000))]);
      },
    };
    this.runs.set(id, run);
    emit({ ts: new Date().toISOString(), kind: 'status', text: `${this.displayName} iniciado (pid ${pid ?? '?'})` });
    return run;
  }

  async getSessionStatus(sessionId: string): Promise<'running' | 'exited' | 'unknown'> {
    const run = this.runs.get(sessionId);
    return run ? run.status() : 'unknown';
  }

  async stopSession(sessionId: string): Promise<void> {
    await this.runs.get(sessionId)?.stop();
  }

  async stopAll(reason: string): Promise<void> {
    await Promise.all([...this.runs.values()].map((r) => r.stop(reason)));
  }

  protected helpHas(probe: ProbeCache, flag: string): boolean {
    return probe.helpText.includes(flag);
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

/** Resume entradas de ferramentas sem vazar conteúdo extenso. */
export function summarizeToolInput(input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const obj = input as Record<string, unknown>;
  for (const key of ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description']) {
    if (typeof obj[key] === 'string') return String(obj[key]).slice(0, 300);
  }
  return JSON.stringify(obj).slice(0, 200);
}

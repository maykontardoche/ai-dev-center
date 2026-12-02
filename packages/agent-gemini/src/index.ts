import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AgentCapabilities, AgentEvent } from '@adc/contracts';
import {
  type AuthenticationInfo,
  BaseCliAdapter,
  type HeadlessInvocation,
  type HeadlessRunOptions,
  type ProbeCache,
  type StreamParser,
  nowIso,
  summarizeToolInput,
  tryParseJson,
  which,
} from '@adc/agent-core';

const TEST_TOOLS = ['npm test', 'pnpm test', 'yarn test', 'npx vitest', 'npx jest', 'node --test', 'pytest', 'go test', 'cargo test', 'dotnet test', 'git status', 'git diff'].map(
  (c) => `run_shell_command(${c})`,
);

/**
 * Adaptador Gemini CLI — usa exclusivamente a CLI oficial:
 *  - `gemini --prompt … --output-format stream-json` (instruções completas via stdin)
 *  - somente leitura: `--approval-mode plan` (declarado apenas se a versão instalada oferece)
 *  - escrita: `--approval-mode auto_edit` + comandos de teste explícitos; nunca `--yolo`.
 * Documentação: https://github.com/google-gemini/gemini-cli
 */
export class GeminiAdapter extends BaseCliAdapter {
  readonly id = 'gemini' as const;
  readonly displayName = 'Gemini CLI';
  readonly minimumVersion = null;
  readonly docsUrl = 'https://github.com/google-gemini/gemini-cli';
  readonly installHint = 'Instale com: npm install -g @google/gemini-cli — https://github.com/google-gemini/gemini-cli';
  readonly loginHint = 'Abra um terminal, execute `gemini` e conclua o login com sua conta Google (ou defina GEMINI_API_KEY).';

  protected findBinary(): string | null {
    return which('gemini');
  }

  protected helpArgs(): string[] {
    return ['--help'];
  }

  private approvalModes(probe: ProbeCache): string[] {
    const m = /approval-mode[\s\S]{0,400}?\[(?:choices|possible values):([^\]]+)\]/i.exec(probe.helpText);
    return m ? m[1].split(/[,\s"]+/).filter(Boolean) : [];
  }

  protected computeCapabilities(probe: ProbeCache): AgentCapabilities {
    const prompt = this.helpHas(probe, '--prompt');
    const stream = this.helpHas(probe, 'stream-json');
    const modes = this.approvalModes(probe);
    return {
      interactiveSession: true,
      headlessExecution: prompt && stream,
      streamingEvents: stream,
      readOnlyMode: modes.includes('plan'),
      workspaceWrite: modes.includes('auto_edit'),
      structuredOutput: false,
      codeReview: prompt,
      resumeSession: this.helpHas(probe, '--resume'),
      authStatusCheck: false,
      notes: [
        modes.includes('plan')
          ? 'Somente leitura via --approval-mode plan; escrita via auto_edit. Nunca usa --yolo.'
          : 'Esta versão não oferece modo somente leitura (approval-mode plan): o NEXUS só delega tarefas de escrita ao Gemini.',
      ],
    };
  }

  async getAuthenticationStatus(): Promise<AuthenticationInfo> {
    const probe = await this.probe();
    if (!probe.binary) return { status: 'UNKNOWN', method: 'unknown', detail: this.installHint };
    if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) return { status: 'AUTHENTICATED', method: 'api-key', detail: 'Chave de API presente no ambiente' };
    if (process.env.GOOGLE_GENAI_USE_VERTEXAI) return { status: 'AUTHENTICATED', method: 'enterprise', detail: 'Vertex AI configurado no ambiente' };
    const dir = path.join(os.homedir(), '.gemini');
    if (fs.existsSync(path.join(dir, 'oauth_creds.json'))) return { status: 'AUTHENTICATED', method: 'subscription', detail: 'Login com conta Google encontrado' };
    return { status: 'PENDING', method: 'unknown', detail: this.loginHint };
  }

  protected buildHeadless(binary: string, opts: HeadlessRunOptions, emit: (e: AgentEvent) => void): HeadlessInvocation {
    const probe = this.probeCache;
    const args = ['--prompt', 'Siga as instruções recebidas pela entrada padrão.', '--output-format', 'stream-json'];
    args.push('--approval-mode', opts.permission === 'read-only' ? 'plan' : 'auto_edit');
    if (opts.model && probe && this.helpHas(probe, '--model')) args.push('--model', opts.model);
    if (opts.permission === 'workspace-write' && (opts.taskKind === 'TEST' || opts.taskKind === 'IMPLEMENT') && probe && this.helpHas(probe, '--allowed-tools')) {
      args.push('--allowed-tools', ...TEST_TOOLS);
    }
    return { command: binary, args, stdin: `${opts.policyPreamble}\n\n---\n\n${opts.prompt}`, parser: new GeminiStreamParser(emit) };
  }
}

/** Interpreta o stream-json do Gemini CLI (init, message, tool_use, tool_result, error, result). */
export class GeminiStreamParser implements StreamParser {
  private buffer = '';
  private lastMessage = '';
  private isError = false;
  private errorMessage: string | undefined;

  constructor(private readonly emit: (e: AgentEvent) => void) {}

  private flushMessage() {
    if (this.buffer.trim()) {
      this.lastMessage = this.buffer;
      this.emit({ ts: nowIso(), kind: 'message', text: this.buffer });
    }
    this.buffer = '';
  }

  onLine(line: string): void {
    const ev = tryParseJson(line);
    if (!ev) return;
    const type = String(ev.type ?? '');
    if (type !== 'message') this.flushMessage();
    switch (type) {
      case 'init':
        this.emit({ ts: nowIso(), kind: 'status', text: `Sessão Gemini iniciada${ev.model ? ` (modelo ${String(ev.model)})` : ''}` });
        break;
      case 'message':
        if (ev.role === 'assistant' && typeof ev.content === 'string') {
          if (ev.delta) this.buffer += ev.content;
          else {
            this.flushMessage();
            this.buffer = ev.content;
            this.flushMessage();
          }
        }
        break;
      case 'tool_use': {
        const name = String(ev.tool_name ?? 'ferramenta');
        this.emit({ ts: nowIso(), kind: /shell/i.test(name) ? 'command' : 'tool', text: `${name} ${summarizeToolInput(ev.parameters)}`.trim(), meta: { tool: name } });
        break;
      }
      case 'tool_result':
        if (ev.status === 'error') this.emit({ ts: nowIso(), kind: 'stderr', text: `Ferramenta falhou: ${String((ev.error as { message?: string } | undefined)?.message ?? '').slice(0, 300)}` });
        break;
      case 'error':
        this.isError = ev.severity !== 'warning';
        this.errorMessage = String(ev.message ?? 'Erro no Gemini CLI').slice(0, 1500);
        this.emit({ ts: nowIso(), kind: this.isError ? 'error' : 'stderr', text: this.errorMessage });
        break;
      case 'result':
        if (ev.status && ev.status !== 'success') {
          this.isError = true;
          this.errorMessage ??= String((ev.error as { message?: string } | undefined)?.message ?? ev.status);
        }
        this.emit({ ts: nowIso(), kind: 'result', text: this.isError ? `Execução terminou com erro: ${this.errorMessage}` : 'Execução concluída', meta: { stats: ev.stats } });
        break;
      default:
        break;
    }
  }

  finish(exitCode: number | null) {
    this.flushMessage();
    return { finalText: this.lastMessage, costUsd: null, isError: this.isError || exitCode !== 0, errorMessage: this.errorMessage };
  }
}

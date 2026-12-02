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
  execCapture,
  nowIso,
  summarizeToolInput,
  tryParseJson,
  which,
} from '@adc/agent-core';

/** Comandos de teste/verificação liberados em tarefas de implementação e testes. */
const TEST_COMMANDS = [
  'npm test',
  'npm run test',
  'pnpm test',
  'pnpm run test',
  'yarn test',
  'node --test',
  'npx vitest',
  'npx jest',
  'pytest',
  'python -m pytest',
  'dotnet test',
  'go test',
  'mvn test',
  'gradle test',
  'git status',
  'git diff',
];
/**
 * Sintaxe oficial de --allowedTools. No Windows o Claude Code executa comandos pela
 * ferramenta PowerShell; em macOS/Linux pela ferramenta Bash — liberamos ambas.
 */
const TEST_TOOLS = TEST_COMMANDS.flatMap((c) => [`Bash(${c}:*)`, `PowerShell(${c}:*)`]);

/**
 * Adaptador Claude Code — usa exclusivamente a CLI oficial:
 *  - `claude --version`, `claude auth status --json`
 *  - `claude -p --output-format stream-json --verbose --permission-mode <plan|acceptEdits>`
 * Documentação: https://code.claude.com/docs
 */
export class ClaudeCodeAdapter extends BaseCliAdapter {
  readonly id = 'claude-code' as const;
  readonly displayName = 'Claude Code';
  readonly minimumVersion = '1.0.0';
  readonly docsUrl = 'https://code.claude.com/docs';
  readonly installHint = 'Instale com: npm install -g @anthropic-ai/claude-code (ou instalador oficial) — https://code.claude.com/docs';
  readonly loginHint = 'Abra um terminal e execute `claude auth login` (ou `claude` e depois /login).';

  protected findBinary(): string | null {
    const extra = [path.join(os.homedir(), '.local', 'bin'), path.join(os.homedir(), '.claude', 'local')];
    return which('claude', extra);
  }

  protected helpArgs(): string[] {
    return ['--help'];
  }

  protected computeCapabilities(probe: ProbeCache): AgentCapabilities {
    const print = this.helpHas(probe, '--print');
    const stream = this.helpHas(probe, 'stream-json');
    const permissionMode = this.helpHas(probe, '--permission-mode');
    return {
      interactiveSession: true,
      headlessExecution: print && stream,
      streamingEvents: stream,
      readOnlyMode: permissionMode && this.helpHas(probe, 'plan'),
      workspaceWrite: permissionMode && this.helpHas(probe, 'acceptEdits'),
      structuredOutput: this.helpHas(probe, '--json-schema'),
      codeReview: print,
      resumeSession: this.helpHas(probe, '--resume'),
      authStatusCheck: true,
      notes: ['Leitura usa --permission-mode plan; escrita usa acceptEdits. Nunca usa bypassPermissions.'],
    };
  }

  async getAuthenticationStatus(): Promise<AuthenticationInfo> {
    const probe = await this.probe();
    if (!probe.binary) return { status: 'UNKNOWN', method: 'unknown' };
    const res = await execCapture(probe.binary, ['auth', 'status', '--json'], { timeoutMs: 15_000 });
    const json = tryParseJson((res.stdout || '').trim());
    if (json && typeof json.loggedIn === 'boolean') {
      // Apenas campos não sensíveis são lidos. E-mail, organização e IDs são descartados.
      const authMethod = String(json.authMethod ?? '');
      const provider = String(json.apiProvider ?? 'firstParty');
      const method =
        provider !== 'firstParty' ? 'enterprise' : /claude\.ai|oauth|subscription/i.test(authMethod) ? 'subscription' : authMethod ? 'api-key' : 'unknown';
      return {
        status: json.loggedIn ? 'AUTHENTICATED' : 'PENDING',
        method,
        detail: json.loggedIn ? `Autenticado via ${method === 'subscription' ? 'assinatura Claude' : method === 'enterprise' ? 'provedor corporativo' : 'chave de API'}` : this.loginHint,
      };
    }
    // Fallback para versões sem `auth status`: apenas presença (nunca conteúdo).
    if (process.env.ANTHROPIC_API_KEY) return { status: 'AUTHENTICATED', method: 'api-key', detail: 'ANTHROPIC_API_KEY presente no ambiente' };
    if (fs.existsSync(path.join(os.homedir(), '.claude', '.credentials.json'))) {
      return { status: 'AUTHENTICATED', method: 'subscription', detail: 'Credencial local encontrada' };
    }
    return { status: 'UNKNOWN', method: 'unknown', detail: 'Não foi possível confirmar a autenticação. ' + this.loginHint };
  }

  protected buildHeadless(binary: string, opts: HeadlessRunOptions, emit: (e: AgentEvent) => void): HeadlessInvocation {
    const probe = this.probeCache;
    const args = ['-p', '--output-format', 'stream-json', '--verbose'];
    args.push('--permission-mode', opts.permission === 'read-only' ? 'plan' : 'acceptEdits');
    if (opts.model && probe && this.helpHas(probe, '--model')) args.push('--model', opts.model);
    // Argumentos sem quebras de linha: shims .cmd do Windows truncam argumentos multilinha.
    args.push('--append-system-prompt', opts.policyPreamble.replace(/\s*\n\s*/g, ' '));
    if (opts.outputSchema && probe && this.helpHas(probe, '--json-schema')) {
      args.push('--json-schema', JSON.stringify(opts.outputSchema));
    }
    if (opts.permission === 'workspace-write' && (opts.taskKind === 'TEST' || opts.taskKind === 'IMPLEMENT')) {
      args.push('--allowedTools', ...TEST_TOOLS);
    }
    return {
      command: binary,
      args,
      stdin: opts.prompt, // prompt via stdin: sem limites de linha de comando e sem escape de shell
      parser: new ClaudeStreamParser(emit),
    };
  }
}

/** Interpreta o formato stream-json do Claude Code. */
export class ClaudeStreamParser implements StreamParser {
  private finalText = '';
  private lastAssistantText = '';
  private costUsd: number | null = null;
  private structured: unknown = undefined;
  private isError = false;
  private errorMessage: string | undefined;

  constructor(private readonly emit: (e: AgentEvent) => void) {}

  onLine(line: string): void {
    const msg = tryParseJson(line);
    if (!msg) {
      this.emit({ ts: nowIso(), kind: 'raw', text: line.slice(0, 2000) });
      return;
    }
    switch (msg.type) {
      case 'system':
        if (msg.subtype === 'init') {
          this.emit({ ts: nowIso(), kind: 'status', text: `Sessão Claude iniciada${msg.model ? ` (modelo ${String(msg.model)})` : ''}` });
        }
        break;
      case 'assistant': {
        const content = ((msg.message as Record<string, unknown> | undefined)?.content ?? []) as Array<Record<string, unknown>>;
        for (const block of content) {
          if (block.type === 'text' && typeof block.text === 'string') {
            this.lastAssistantText = block.text;
            this.emit({ ts: nowIso(), kind: 'message', text: block.text });
          } else if (block.type === 'tool_use') {
            this.emit({
              ts: nowIso(),
              kind: block.name === 'Bash' ? 'command' : 'tool',
              text: `${String(block.name)} ${summarizeToolInput(block.input)}`.trim(),
              meta: { tool: block.name },
            });
          } else if (block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking.trim()) {
            this.emit({ ts: nowIso(), kind: 'thinking', text: block.thinking.slice(0, 1500) });
          }
        }
        break;
      }
      case 'result': {
        this.finalText = typeof msg.result === 'string' ? msg.result : this.lastAssistantText;
        if (typeof msg.total_cost_usd === 'number') this.costUsd = msg.total_cost_usd;
        if (msg.structured_output !== undefined) this.structured = msg.structured_output;
        this.isError = Boolean(msg.is_error) || (typeof msg.subtype === 'string' && msg.subtype.startsWith('error'));
        if (this.isError) this.errorMessage = typeof msg.result === 'string' ? msg.result.slice(0, 1500) : String(msg.subtype);
        this.emit({
          ts: nowIso(),
          kind: 'result',
          text: this.isError ? `Execução terminou com erro: ${this.errorMessage}` : 'Execução concluída',
          meta: { numTurns: msg.num_turns, durationMs: msg.duration_ms, costUsd: this.costUsd },
        });
        break;
      }
      default:
        break; // mensagens 'user' (tool_result) não são retransmitidas: podem conter conteúdo de arquivos
    }
  }

  finish(exitCode: number | null) {
    return {
      finalText: this.finalText || this.lastAssistantText,
      costUsd: this.costUsd,
      structured: this.structured,
      isError: this.isError || exitCode !== 0,
      errorMessage: this.errorMessage,
    };
  }
}

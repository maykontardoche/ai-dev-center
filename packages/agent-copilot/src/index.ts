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

/** Comandos de teste liberados em tarefas de escrita (sintaxe `shell(comando subcomando)`). */
const TEST_RULES = [
  'shell(npm test)',
  'shell(pnpm test)',
  'shell(yarn test)',
  'shell(npx vitest)',
  'shell(npx jest)',
  'shell(pytest)',
  'shell(go test)',
  'shell(cargo test)',
  'shell(dotnet test)',
  'shell(mvn test)',
  'shell(gradle test)',
  'shell(git status)',
  'shell(git diff)',
];
/** Bloqueios que valem mesmo com regras de liberação (deny vence allow no Copilot CLI). */
const ALWAYS_DENY = ['shell(git push)', 'shell(git remote)', 'shell(gh pr)', 'shell(gh release)', 'shell(npm publish)', 'memory'];

/**
 * Adaptador GitHub Copilot CLI — usa exclusivamente a CLI oficial:
 *  - `copilot -p <prompt> --output-format json` (JSONL)
 *  - somente leitura: `--deny-tool write` (deny vence qualquer allow; comandos que não são
 *    somente leitura pedem aprovação, que no modo -p é negada automaticamente)
 *  - escrita: `--allow-tool write` + comandos de teste explícitos; nunca `--allow-all`/`--yolo`.
 * Documentação: https://docs.github.com/copilot/how-tos/copilot-cli
 */
export class CopilotAdapter extends BaseCliAdapter {
  readonly id = 'copilot' as const;
  readonly displayName = 'GitHub Copilot';
  readonly minimumVersion = null;
  readonly docsUrl = 'https://docs.github.com/copilot/how-tos/copilot-cli';
  readonly installHint = 'Instale o GitHub Copilot CLI (winget install GitHub.Copilot ou npm install -g @github/copilot) — https://docs.github.com/copilot/how-tos/copilot-cli';
  readonly loginHint = 'Abra um terminal e execute `copilot login` com a sua conta do GitHub.';

  protected findBinary(): string | null {
    const extra = [path.join(process.env.LOCALAPPDATA ?? '', 'GitHubCopilotCLI'), path.join(os.homedir(), '.local', 'bin')];
    return which('copilot', extra);
  }

  protected helpArgs(): string[] {
    return ['--help'];
  }

  protected computeCapabilities(probe: ProbeCache): AgentCapabilities {
    const print = this.helpHas(probe, '--prompt');
    const json = this.helpHas(probe, '--output-format') && /json/i.test(probe.helpText);
    const deny = this.helpHas(probe, '--deny-tool');
    return {
      interactiveSession: true,
      headlessExecution: print && json,
      streamingEvents: json,
      readOnlyMode: print && deny,
      workspaceWrite: print && this.helpHas(probe, '--allow-tool'),
      structuredOutput: false,
      codeReview: print,
      resumeSession: this.helpHas(probe, '--resume'),
      authStatusCheck: false,
      notes: [
        'Somente leitura: --deny-tool write (regras de bloqueio vencem qualquer liberação). Escrita: --allow-tool write + comandos de teste. Nunca usa --allow-all/--yolo.',
        'Usa a assinatura do GitHub Copilot do próprio usuário.',
      ],
    };
  }

  async getAuthenticationStatus(): Promise<AuthenticationInfo> {
    const probe = await this.probe();
    if (!probe.binary) return { status: 'UNKNOWN', method: 'unknown', detail: this.installHint };
    if (process.env.COPILOT_GITHUB_TOKEN || process.env.GH_TOKEN || process.env.GITHUB_TOKEN) {
      return { status: 'AUTHENTICATED', method: 'api-key', detail: 'Token do GitHub presente no ambiente' };
    }
    // O token fica no cofre de credenciais do sistema; não há comando de status sem custo.
    // Sinal seguro: sessões anteriores concluídas neste computador.
    const home = process.env.COPILOT_HOME || path.join(os.homedir(), '.copilot');
    try {
      const sessions = fs.readdirSync(path.join(home, 'session-state'));
      if (sessions.length > 0) return { status: 'AUTHENTICATED', method: 'subscription', detail: 'Copilot CLI já executou sessões neste computador' };
    } catch {
      /* sem histórico */
    }
    return { status: 'PENDING', method: 'unknown', detail: `${this.loginHint} Depois rode \`copilot\` uma vez para concluir a configuração.` };
  }

  protected buildHeadless(binary: string, opts: HeadlessRunOptions, emit: (e: AgentEvent) => void): HeadlessInvocation {
    const probe = this.probeCache;
    const has = (flag: string) => Boolean(probe && this.helpHas(probe, flag));
    const isShim = /\.(cmd|bat)$/i.test(binary);
    const fullPrompt = `${opts.policyPreamble}\n\n---\n\n${opts.prompt}`;
    const prompt = isShim ? fullPrompt.replace(/\s*\r?\n\s*/g, ' ') : fullPrompt;
    const args = ['-p', prompt, '--output-format', 'json'];
    if (has('--no-color')) args.push('--no-color');
    if (has('--no-auto-update')) args.push('--no-auto-update');
    if (has('--no-ask-user')) args.push('--no-ask-user');
    if (opts.model && has('--model')) args.push('--model', opts.model);
    if (opts.permission === 'read-only') {
      args.push('--deny-tool', 'write');
    } else {
      args.push('--allow-tool', 'write');
      if (opts.taskKind === 'TEST' || opts.taskKind === 'IMPLEMENT') for (const r of TEST_RULES) args.push('--allow-tool', r);
    }
    for (const r of ALWAYS_DENY) args.push('--deny-tool', r);
    return { command: binary, args, parser: new CopilotStreamParser(emit) };
  }
}

/** Interpreta o JSONL de `copilot -p --output-format json`. Eventos efêmeros são ignorados. */
export class CopilotStreamParser implements StreamParser {
  private lastMessage = '';
  private isError = false;
  private errorMessage: string | undefined;
  private model: string | null = null;

  constructor(private readonly emit: (e: AgentEvent) => void) {}

  onLine(line: string): void {
    const ev = tryParseJson(line);
    if (!ev || ev.ephemeral) return;
    const type = String(ev.type ?? '');
    const data = (ev.data ?? {}) as Record<string, unknown>;
    switch (type) {
      case 'session.start':
        this.emit({ ts: nowIso(), kind: 'status', text: 'Sessão GitHub Copilot iniciada' });
        break;
      case 'session.auto_mode_resolved':
      case 'session.model_change': {
        const m = String(data.chosenModel ?? data.newModel ?? '');
        if (m && m !== 'auto' && m !== this.model) {
          this.model = m;
          this.emit({ ts: nowIso(), kind: 'status', text: `Modelo: ${m}` });
        }
        break;
      }
      case 'assistant.message': {
        const content = typeof data.content === 'string' ? data.content : '';
        if (content.trim()) {
          this.lastMessage = content;
          this.emit({ ts: nowIso(), kind: 'message', text: content });
        }
        break;
      }
      case 'assistant.reasoning': {
        const content = typeof data.content === 'string' ? data.content : '';
        if (content.trim()) this.emit({ ts: nowIso(), kind: 'thinking', text: content.slice(0, 1500) });
        break;
      }
      case 'tool.execution_start': {
        const name = String(data.toolName ?? 'ferramenta');
        const isShell = /shell|bash|powershell/i.test(name);
        this.emit({ ts: nowIso(), kind: isShell ? 'command' : 'tool', text: `${name} ${summarizeToolInput(data.arguments)}`.trim(), meta: { tool: name } });
        break;
      }
      case 'tool.execution_complete':
        if (data.success === false) {
          const err = (data.error ?? {}) as Record<string, unknown>;
          this.emit({ ts: nowIso(), kind: 'stderr', text: `Ferramenta recusada/falhou: ${String(err.message ?? data.toolCallId ?? '').slice(0, 300)}` });
        }
        break;
      case 'session.error':
      case 'error':
        this.isError = true;
        this.errorMessage = String(data.message ?? ev.message ?? 'Erro no Copilot').slice(0, 1500);
        this.emit({ ts: nowIso(), kind: 'error', text: this.errorMessage });
        break;
      case 'result': {
        const exit = typeof ev.exitCode === 'number' ? ev.exitCode : 0;
        const usage = (ev.usage ?? {}) as Record<string, unknown>;
        if (exit !== 0) {
          this.isError = true;
          this.errorMessage ??= `Copilot terminou com código ${exit}`;
        }
        this.emit({ ts: nowIso(), kind: 'result', text: this.isError ? `Execução terminou com erro: ${this.errorMessage}` : 'Execução concluída', meta: { premiumRequests: usage.premiumRequests } });
        break;
      }
      default:
        break; // resultados de ferramentas não são retransmitidos (podem conter conteúdo de arquivos)
    }
  }

  finish(exitCode: number | null) {
    return {
      finalText: this.lastMessage,
      costUsd: null,
      isError: this.isError || exitCode !== 0,
      errorMessage: this.errorMessage,
    };
  }
}

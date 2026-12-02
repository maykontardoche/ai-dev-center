import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AgentCapabilities, AgentEvent } from '@adc/contracts';
import {
  type AuthenticationInfo,
  BaseCliAdapter,
  type HeadlessInvocation,
  type HeadlessRunOptions,
  type ProbeCache,
  type StreamParser,
  execCapture,
  extractJsonObject,
  nowIso,
  tryParseJson,
  which,
} from '@adc/agent-core';

/**
 * Adaptador OpenAI Codex — usa exclusivamente a CLI oficial:
 *  - `codex --version`, `codex login status`
 *  - `codex exec --json -s <read-only|workspace-write> -C <dir> -` (prompt via stdin)
 * Repositório: https://github.com/openai/codex
 */
export class CodexAdapter extends BaseCliAdapter {
  readonly id = 'codex' as const;
  readonly displayName = 'OpenAI Codex';
  readonly minimumVersion = '0.40.0';
  readonly docsUrl = 'https://developers.openai.com/codex/cli';
  readonly installHint = 'Instale com: npm install -g @openai/codex — https://developers.openai.com/codex/cli';
  readonly loginHint = 'Abra um terminal e execute `codex login` (conta ChatGPT) ou `codex login --with-api-key`.';

  protected findBinary(): string | null {
    return which('codex');
  }

  protected helpArgs(): string[] {
    return ['exec', '--help'];
  }

  protected computeCapabilities(probe: ProbeCache): AgentCapabilities {
    const json = this.helpHas(probe, '--json');
    const sandbox = this.helpHas(probe, '--sandbox');
    return {
      interactiveSession: true,
      headlessExecution: json && sandbox,
      streamingEvents: json,
      readOnlyMode: sandbox && this.helpHas(probe, 'read-only'),
      workspaceWrite: sandbox && this.helpHas(probe, 'workspace-write'),
      structuredOutput: this.helpHas(probe, '--output-schema'),
      codeReview: this.helpHas(probe, 'review'),
      resumeSession: this.helpHas(probe, 'resume'),
      authStatusCheck: true,
      notes: ['Isolamento pelo sandbox oficial do Codex (read-only / workspace-write). Nunca usa danger-full-access.'],
    };
  }

  async getAuthenticationStatus(): Promise<AuthenticationInfo> {
    const probe = await this.probe();
    if (!probe.binary) return { status: 'UNKNOWN', method: 'unknown' };
    const res = await execCapture(probe.binary, ['login', 'status'], { timeoutMs: 15_000 });
    const out = `${res.stdout}\n${res.stderr}`;
    if (/not logged in/i.test(out)) return { status: 'PENDING', method: 'unknown', detail: this.loginHint };
    if (/logged in/i.test(out)) {
      if (/chatgpt/i.test(out)) {
        return { status: 'AUTHENTICATED', method: 'subscription', detail: 'Autenticado via conta ChatGPT (limites do plano ChatGPT)' };
      }
      if (/api key/i.test(out)) {
        return { status: 'AUTHENTICATED', method: 'api-key', detail: 'Autenticado via chave de API (cobrança por uso na OpenAI)' };
      }
      return { status: 'AUTHENTICATED', method: 'unknown' };
    }
    return { status: 'UNKNOWN', method: 'unknown', detail: 'Não foi possível confirmar a autenticação. ' + this.loginHint };
  }

  protected buildHeadless(binary: string, opts: HeadlessRunOptions, emit: (e: AgentEvent) => void): HeadlessInvocation {
    const args = ['exec', '--json', '--color', 'never'];
    args.push('--sandbox', opts.permission === 'read-only' ? 'read-only' : 'workspace-write');
    args.push('--cd', opts.cwd);
    if (!opts.isGitRepo) args.push('--skip-git-repo-check');
    if (opts.model && this.probeCache && this.helpHas(this.probeCache, '--model')) args.push('--model', opts.model);

    let schemaFile: string | null = null;
    if (opts.outputSchema && this.probeCache && this.helpHas(this.probeCache, '--output-schema')) {
      schemaFile = path.join(os.tmpdir(), `adc-codex-schema-${randomUUID()}.json`);
      fs.writeFileSync(schemaFile, JSON.stringify(opts.outputSchema), { mode: 0o600 });
      args.push('--output-schema', schemaFile);
    }
    args.push('-'); // lê instruções do stdin

    const prompt = `${opts.policyPreamble}\n\n---\n\n${opts.prompt}`;
    return {
      command: binary,
      args,
      stdin: prompt,
      cleanup: () => {
        if (schemaFile) fs.rm(schemaFile, { force: true }, () => undefined);
      },
      parser: new CodexStreamParser(emit, Boolean(schemaFile)),
    };
  }
}

/** Interpreta o JSONL de `codex exec --json`. Tipos desconhecidos são ignorados com segurança. */
export class CodexStreamParser implements StreamParser {
  private lastMessage = '';
  private isError = false;
  private errorMessage: string | undefined;
  private changedFiles = new Set<string>();

  constructor(
    private readonly emit: (e: AgentEvent) => void,
    private readonly expectStructured = false,
  ) {}

  onLine(line: string): void {
    const ev = tryParseJson(line);
    if (!ev) return;
    const type = String(ev.type ?? '');
    const item = (ev.item ?? {}) as Record<string, unknown>;
    const itemType = String(item.type ?? item.item_type ?? '');

    if (type === 'thread.started') {
      this.emit({ ts: nowIso(), kind: 'status', text: 'Sessão Codex iniciada' });
    } else if (type === 'item.started' && itemType === 'command_execution') {
      this.emit({ ts: nowIso(), kind: 'command', text: String(item.command ?? '').slice(0, 500) });
    } else if (type === 'item.completed') {
      if (itemType === 'agent_message' || itemType === 'assistant_message') {
        this.lastMessage = String(item.text ?? '');
        this.emit({ ts: nowIso(), kind: 'message', text: this.lastMessage });
      } else if (itemType === 'reasoning') {
        this.emit({ ts: nowIso(), kind: 'thinking', text: String(item.text ?? '').slice(0, 1500) });
      } else if (itemType === 'command_execution') {
        this.emit({
          ts: nowIso(),
          kind: 'command',
          text: `${String(item.command ?? '')} → código ${String(item.exit_code ?? '?')}`.slice(0, 600),
          meta: { exitCode: item.exit_code },
        });
      } else if (itemType === 'file_change') {
        const changes = (item.changes ?? []) as Array<Record<string, unknown>>;
        for (const c of changes) if (typeof c.path === 'string') this.changedFiles.add(c.path);
        this.emit({ ts: nowIso(), kind: 'tool', text: `Arquivos alterados: ${changes.map((c) => `${c.kind ?? ''} ${c.path ?? ''}`.trim()).join(', ')}`.slice(0, 1000) });
      } else if (itemType === 'mcp_tool_call' || itemType === 'web_search') {
        this.emit({ ts: nowIso(), kind: 'tool', text: `${itemType} ${String(item.tool ?? item.query ?? '')}`.slice(0, 300) });
      }
    } else if (type === 'turn.completed') {
      this.emit({ ts: nowIso(), kind: 'result', text: 'Execução concluída', meta: { usage: ev.usage } });
    } else if (type === 'turn.failed' || type === 'error') {
      this.isError = true;
      const err = (ev.error ?? {}) as Record<string, unknown>;
      this.errorMessage = String(err.message ?? ev.message ?? 'Erro no Codex').slice(0, 1500);
      this.emit({ ts: nowIso(), kind: 'error', text: this.errorMessage });
    }
  }

  finish(exitCode: number | null) {
    return {
      finalText: this.lastMessage,
      costUsd: null,
      structured: this.expectStructured ? extractJsonObject(this.lastMessage) ?? undefined : undefined,
      isError: this.isError || exitCode !== 0,
      errorMessage: this.errorMessage,
    };
  }

  get files(): string[] {
    return [...this.changedFiles];
  }
}

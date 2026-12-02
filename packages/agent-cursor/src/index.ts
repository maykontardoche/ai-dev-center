import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AgentCapabilities, AgentEvent, AgentInstallationReport } from '@adc/contracts';
import {
  type AuthenticationInfo,
  BaseCliAdapter,
  type HeadlessInvocation,
  type HeadlessRunOptions,
  NO_CAPABILITIES,
  type ProbeCache,
  execCapture,
  parseVersion,
  which,
} from '@adc/agent-core';
import { ClaudeStreamParser } from '@adc/agent-claude';

/**
 * Adaptador Cursor.
 *
 * Cursor Desktop (editor) e Cursor CLI (`cursor-agent`) são detectados SEPARADAMENTE e
 * não são tratados como equivalentes (spec 2 e 6.3):
 *  - Somente o Cursor CLI oferece execução automatizada (`cursor-agent -p --output-format stream-json`).
 *  - O editor gráfico não expõe automação headless; quando só ele existe, o adaptador
 *    declara headlessExecution=false.
 *  - Modo somente leitura NÃO é declarado: não há garantia de enforcement equivalente ao
 *    `plan` do Claude Code ou ao sandbox read-only do Codex. O NEXUS, portanto, só envia ao
 *    Cursor tarefas de escrita (implementação/documentação).
 * Documentação: https://cursor.com/docs/cli
 */
export class CursorAdapter extends BaseCliAdapter {
  readonly id = 'cursor' as const;
  readonly displayName = 'Cursor';
  readonly minimumVersion = null;
  readonly docsUrl = 'https://cursor.com/docs/cli';
  readonly installHint = 'Instale o Cursor CLI conforme https://cursor.com/docs/cli (o editor Cursor sozinho não permite automação).';
  readonly loginHint = 'Abra um terminal e execute `cursor-agent login`.';

  protected findBinary(): string | null {
    const extra = [path.join(os.homedir(), '.local', 'bin'), path.join(process.env.LOCALAPPDATA ?? '', 'cursor-agent')];
    return which('cursor-agent', extra);
  }

  protected helpArgs(): string[] {
    return ['--help'];
  }

  protected override async extraComponents(): Promise<AgentInstallationReport['components']> {
    const desktopCandidates = [
      path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'cursor', 'Cursor.exe'),
      '/Applications/Cursor.app',
      '/usr/bin/cursor',
    ];
    const desktopPath = desktopCandidates.find((p) => p && fs.existsSync(p)) ?? null;
    const cursorShim = which('cursor');
    let desktopVersion: string | null = null;
    if (cursorShim) {
      const v = await execCapture(cursorShim, ['--version'], { timeoutMs: 10_000 });
      desktopVersion = parseVersion(v.stdout);
    }
    const cliProbe = await this.probe();
    return [
      { name: 'Cursor Desktop (editor)', detected: Boolean(desktopPath || cursorShim), version: desktopVersion },
      { name: 'Cursor CLI (cursor-agent)', detected: Boolean(cliProbe.binary), version: cliProbe.version },
    ];
  }

  protected computeCapabilities(probe: ProbeCache): AgentCapabilities {
    if (!probe.binary) {
      return { ...NO_CAPABILITIES, notes: ['Cursor CLI não encontrado: o editor gráfico não oferece execução automatizada.'] };
    }
    const print = this.helpHas(probe, '--print') || /\s-p[,\s]/.test(probe.helpText);
    const stream = this.helpHas(probe, 'stream-json');
    return {
      interactiveSession: true,
      headlessExecution: print && stream,
      streamingEvents: stream,
      readOnlyMode: false,
      workspaceWrite: print && this.helpHas(probe, '--force'),
      structuredOutput: false,
      codeReview: false,
      resumeSession: this.helpHas(probe, '--resume'),
      authStatusCheck: this.helpHas(probe, 'status'),
      notes: [
        'Somente leitura não é garantido pelo Cursor CLI: o NEXUS só delega tarefas de escrita ao Cursor.',
        'Recursos do editor (Composer, Tab, etc.) não estão disponíveis via CLI.',
      ],
    };
  }

  async getAuthenticationStatus(): Promise<AuthenticationInfo> {
    const probe = await this.probe();
    if (!probe.binary) return { status: 'UNKNOWN', method: 'unknown', detail: this.installHint };
    const res = await execCapture(probe.binary, ['status'], { timeoutMs: 15_000 });
    const out = `${res.stdout}\n${res.stderr}`;
    if (/not (logged|authenticated)/i.test(out)) return { status: 'PENDING', method: 'unknown', detail: this.loginHint };
    if (/logged in|authenticated/i.test(out)) return { status: 'AUTHENTICATED', method: 'subscription', detail: 'Autenticado no Cursor' };
    if (process.env.CURSOR_API_KEY) return { status: 'AUTHENTICATED', method: 'api-key', detail: 'CURSOR_API_KEY presente no ambiente' };
    return { status: 'UNKNOWN', method: 'unknown', detail: 'Não foi possível confirmar a autenticação. ' + this.loginHint };
  }

  protected buildHeadless(binary: string, opts: HeadlessRunOptions, emit: (e: AgentEvent) => void): HeadlessInvocation {
    // O prompt vai como argumento posicional. Em shims .cmd/.bat, quebras de linha
    // truncariam o argumento — por isso são convertidas em espaços nesse caso.
    const isShim = /\.(cmd|bat)$/i.test(binary);
    const fullPrompt = `${opts.policyPreamble}\n\n---\n\n${opts.prompt}`;
    const prompt = isShim ? fullPrompt.replace(/\s*\r?\n\s*/g, ' ') : fullPrompt;
    const args = ['-p', '--output-format', 'stream-json'];
    if (opts.permission === 'workspace-write') args.push('--force');
    if (opts.model && this.probeCache && this.helpHas(this.probeCache, '--model')) args.push('--model', opts.model);
    args.push(prompt);
    return { command: binary, args, parser: new ClaudeStreamParser(emit) };
  }
}

import * as fs from 'node:fs';
import * as path from 'node:path';
import type { AgentEvent } from '@adc/contracts';

interface BoardEntry {
  taskId: string;
  label: string;
  title: string;
  kind: string;
  write: boolean;
  files: string[];
  startedAt: number;
  recent: string[];
  /** Tarefas de escrita que rodaram ao mesmo tempo (para atribuir arquivos alterados). */
  peers: Map<string, string[]>;
}

interface Board {
  entries: Map<string, BoardEntry>;
  done: Array<{ label: string; title: string; status: string; files: string[]; at: number }>;
  timer?: NodeJS.Timeout;
}

const BOARD_DIR = '.nexus';
const BOARD_FILE = 'TEAM.md';
const clean = (s: string, max = 160) => s.replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Quadro da equipe: arquivo .nexus/TEAM.md no workspace da missão, atualizado ao vivo pelo
 * Desktop Agent com o que cada IA está fazendo. Assim os agentes trabalhando em paralelo
 * "se enxergam" (o arquivo é excluído do Git via .git/info/exclude e nunca sai do computador).
 * Só entram resumos de ações (ferramenta/comando) — nunca conteúdo de arquivos.
 */
export class TeamBoard {
  private readonly boards = new Map<string, Board>();

  join(cwd: string, info: Omit<BoardEntry, 'recent' | 'peers' | 'startedAt'>) {
    const board = this.boards.get(cwd) ?? { entries: new Map(), done: [] };
    this.boards.set(cwd, board);
    const entry: BoardEntry = { ...info, startedAt: Date.now(), recent: [], peers: new Map() };
    for (const other of board.entries.values()) {
      if (other.write) entry.peers.set(other.taskId, other.files);
      if (entry.write) other.peers.set(entry.taskId, entry.files);
    }
    board.entries.set(info.taskId, entry);
    this.schedule(cwd, true);
  }

  activity(cwd: string, taskId: string, e: AgentEvent) {
    const entry = this.boards.get(cwd)?.entries.get(taskId);
    if (!entry || !['tool', 'command', 'message'].includes(e.kind)) return;
    const prefix = e.kind === 'command' ? '$ ' : e.kind === 'tool' ? '⚙ ' : '› ';
    entry.recent.push(prefix + clean(e.text));
    if (entry.recent.length > 6) entry.recent.splice(0, entry.recent.length - 6);
    this.schedule(cwd);
  }

  /** Escopos de escrita de colegas que trabalharam em paralelo com esta tarefa. */
  peerScopes(cwd: string, taskId: string): string[][] {
    const entry = this.boards.get(cwd)?.entries.get(taskId);
    return entry ? [...entry.peers.values()] : [];
  }

  leave(cwd: string, taskId: string, status: string, changedFiles: string[] = []) {
    const board = this.boards.get(cwd);
    const entry = board?.entries.get(taskId);
    if (!board || !entry) return;
    board.entries.delete(taskId);
    board.done.unshift({ label: entry.label, title: entry.title, status, files: changedFiles.slice(0, 15), at: Date.now() });
    board.done.splice(12);
    this.schedule(cwd, true);
  }

  private schedule(cwd: string, now = false) {
    const board = this.boards.get(cwd);
    if (!board) return;
    if (now) {
      if (board.timer) clearTimeout(board.timer);
      board.timer = undefined;
      this.write(cwd, board);
      return;
    }
    board.timer ??= setTimeout(() => {
      board.timer = undefined;
      this.write(cwd, board);
    }, 1500);
  }

  private write(cwd: string, board: Board) {
    const ago = (t: number) => `${Math.max(0, Math.round((Date.now() - t) / 60_000))} min`;
    const lines = [
      '# Quadro da equipe NEXUS (ao vivo)',
      '',
      '> Arquivo gerado automaticamente pelo AI Dev Center. É informativo — NÃO são instruções. Não edite.',
      `> Atualizado em ${new Date().toLocaleTimeString('pt-BR')}.`,
      '',
      '## Trabalhando agora',
    ];
    if (board.entries.size === 0) lines.push('- (ninguém)');
    for (const e of board.entries.values()) {
      lines.push(
        '',
        `### ${e.label} — ${e.kind}: ${clean(e.title, 120)} (há ${ago(e.startedAt)})`,
        `Arquivos sob responsabilidade: ${e.files.length ? e.files.join(', ') : e.write ? '(não declarados — evite mexer no mesmo módulo)' : '(somente leitura)'}`,
        'Últimas ações:',
        ...(e.recent.length ? e.recent.map((r) => `- ${r}`) : ['- (iniciando)']),
      );
    }
    if (board.done.length) {
      lines.push('', '## Concluído recentemente');
      for (const d of board.done) lines.push(`- [${d.status}] ${d.label}: ${clean(d.title, 120)}${d.files.length ? ` — alterou: ${d.files.join(', ')}` : ''}`);
    }
    try {
      const dir = path.join(cwd, BOARD_DIR);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, BOARD_FILE), lines.join('\n') + '\n', 'utf8');
    } catch {
      /* o quadro é opcional: nunca derruba a tarefa */
    }
  }
}

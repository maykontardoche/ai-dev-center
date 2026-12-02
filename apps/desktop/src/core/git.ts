import * as fs from 'node:fs';
import * as path from 'node:path';
import { execCapture } from '@adc/agent-core';
import { sanitizeRemoteUrl } from '@adc/security';

async function git(cwd: string, args: string[], timeoutMs = 20_000) {
  return execCapture('git', ['-C', cwd, ...args], { timeoutMs });
}

export interface GitInfo {
  isGitRepo: boolean;
  repositoryUrl: string | null;
  currentBranch: string | null;
  defaultBranch: string | null;
}

export async function gitInfo(dir: string): Promise<GitInfo> {
  const inside = await git(dir, ['rev-parse', '--is-inside-work-tree']);
  if (inside.code !== 0 || inside.stdout.trim() !== 'true') {
    return { isGitRepo: false, repositoryUrl: null, currentBranch: null, defaultBranch: null };
  }
  const [remote, branch, head] = await Promise.all([
    git(dir, ['remote', 'get-url', 'origin']),
    git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']),
    git(dir, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']),
  ]);
  return {
    isGitRepo: true,
    repositoryUrl: remote.code === 0 ? sanitizeRemoteUrl(remote.stdout.trim()) : null,
    currentBranch: branch.code === 0 ? branch.stdout.trim() : null,
    defaultBranch: head.code === 0 ? head.stdout.trim().replace(/^origin\//, '') : null,
  };
}

/** Mapa caminho → status (porcelain v1). Somente metadados — nunca conteúdo. */
export async function statusSnapshot(dir: string): Promise<Map<string, string>> {
  const res = await git(dir, ['status', '--porcelain=v1', '-uall'], 30_000);
  const map = new Map<string, string>();
  if (res.code !== 0) return map;
  for (const line of res.stdout.split('\n')) {
    if (line.length < 4) continue;
    const status = line.slice(0, 2);
    let file = line.slice(3).trim();
    if (file.includes(' -> ')) file = file.split(' -> ')[1];
    file = file.replace(/^"|"$/g, '');
    // Status + tamanho + mtime: detecta edições em arquivos que JÁ estavam modificados/não rastreados
    // (ex.: um colega altera de novo um arquivo criado na rodada anterior).
    let sig = '';
    try {
      const st = fs.statSync(path.join(dir, file));
      sig = `|${st.size}|${Math.round(st.mtimeMs)}`;
    } catch {
      /* removido */
    }
    map.set(file, status + sig);
  }
  return map;
}

export function changedSince(before: Map<string, string>, after: Map<string, string>): string[] {
  const changed: string[] = [];
  for (const [file, status] of after) if (before.get(file) !== status) changed.push(file);
  for (const file of before.keys()) if (!after.has(file)) changed.push(file);
  return changed.sort();
}

export async function diffStat(dir: string): Promise<string | null> {
  const res = await git(dir, ['diff', '--stat', '--no-color', 'HEAD'], 30_000);
  if (res.code !== 0) return null;
  const text = res.stdout.trim();
  return text ? text.slice(-4500) : null;
}

/**
 * Garante um git worktree isolado por missão (spec 8 — Paralelismo).
 * Branch: nexus/<sufixo da missão>. Base: HEAD atual do repositório.
 */
const worktreeLocks = new Map<string, Promise<{ path: string; branch: string }>>();

/** Tarefas paralelas da mesma missão compartilham o worktree: a criação é serializada. */
export function ensureWorktree(repo: string, key: string, baseDir: string): Promise<{ path: string; branch: string }> {
  const id = `|`;
  const prev = worktreeLocks.get(id) ?? Promise.resolve(null);
  const next = prev.catch(() => null).then(() => createWorktree(repo, key, baseDir));
  worktreeLocks.set(id, next);
  void next.finally(() => {
    if (worktreeLocks.get(id) === next) worktreeLocks.delete(id);
  }).catch(() => undefined);
  return next;
}

async function createWorktree(repo: string, key: string, baseDir: string): Promise<{ path: string; branch: string }> {
  const safeKey = key.replace(/[^a-zA-Z0-9_-]/g, '').slice(-16) || 'missao';
  const branch = `nexus/${safeKey}`;
  const wtPath = path.join(baseDir, 'worktrees', `${path.basename(repo).replace(/[^a-zA-Z0-9_.-]/g, '_')}-${safeKey}`);
  if (fs.existsSync(path.join(wtPath, '.git'))) return { path: wtPath, branch };

  fs.mkdirSync(path.dirname(wtPath), { recursive: true });
  const branchExists = (await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])).code === 0;
  const res = branchExists ? await git(repo, ['worktree', 'add', wtPath, branch], 120_000) : await git(repo, ['worktree', 'add', '-b', branch, wtPath, 'HEAD'], 120_000);
  if (res.code !== 0) throw new Error(`Falha ao criar worktree: ${res.stderr.trim().slice(0, 500)}`);

  // Reaproveita dependências JS já instaladas (junction não exige privilégios no Windows).
  const nm = path.join(repo, 'node_modules');
  const nmTarget = path.join(wtPath, 'node_modules');
  if (fs.existsSync(nm) && !fs.existsSync(nmTarget)) {
    try {
      fs.symlinkSync(nm, nmTarget, process.platform === 'win32' ? 'junction' : 'dir');
    } catch {
      /* opcional */
    }
  }
  return { path: wtPath, branch };
}

/** Adiciona um padrão ao .git/info/exclude (vale para todos os worktrees) sem tocar no .gitignore do projeto. */
export async function excludeFromGit(dir: string, pattern: string): Promise<void> {
  const res = await git(dir, ['rev-parse', '--git-common-dir']);
  if (res.code !== 0) return;
  const common = path.resolve(dir, res.stdout.trim());
  const file = path.join(common, 'info', 'exclude');
  try {
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (current.split(/\r?\n/).includes(pattern)) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${current.endsWith('\n') || !current ? '' : '\n'}# AI Dev Center: quadro da equipe\n${pattern}\n`);
  } catch {
    /* opcional */
  }
}
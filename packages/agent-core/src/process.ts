import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import crossSpawn from 'cross-spawn';

const isWindows = process.platform === 'win32';

/** Localiza um executável no PATH respeitando PATHEXT no Windows (sem usar shell). */
export function which(command: string, extraDirs: string[] = []): string | null {
  if (!/^[A-Za-z0-9._-]+$/.test(command)) return null;
  const dirs = [...extraDirs, ...(process.env.PATH ?? '').split(path.delimiter)].filter(Boolean);
  const exts = isWindows ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').map((e) => e.toLowerCase()) : [''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, command + ext);
      try {
        const stat = fs.statSync(candidate);
        if (stat.isFile()) return candidate;
      } catch {
        /* continua */
      }
    }
  }
  return null;
}

export interface CaptureResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Executa um comando curto (ex.: --version) com timeout, sem shell e sem stdin. */
export function execCapture(
  command: string,
  args: string[],
  opts: { timeoutMs?: number; cwd?: string; env?: NodeJS.ProcessEnv; maxBytes?: number } = {},
): Promise<CaptureResult> {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const maxBytes = opts.maxBytes ?? 512 * 1024;
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = crossSpawn(command, args, {
        cwd: opts.cwd,
        env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', ...opts.env },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      resolve({ code: null, stdout: '', stderr: String(err), timedOut: false });
      return;
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout?.on('data', (d: Buffer) => {
      if (stdout.length < maxBytes) stdout += d.toString('utf8');
    });
    child.stderr?.on('data', (d: Buffer) => {
      if (stderr.length < maxBytes) stderr += d.toString('utf8');
    });
    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child.pid);
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr: stderr + String(err), timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

export interface SpawnedProcess {
  child: ChildProcess;
  pid: number | null;
}

/** Inicia processo longo sem shell (cross-spawn trata shims .cmd do Windows com escape seguro). */
export function spawnAgentProcess(
  command: string,
  args: string[],
  opts: { cwd: string; env?: NodeJS.ProcessEnv; stdin?: string },
): SpawnedProcess {
  const child = crossSpawn(command, args, {
    cwd: opts.cwd,
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', CI: '1', ...opts.env },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    detached: !isWindows,
  });
  if (opts.stdin !== undefined) {
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(opts.stdin, 'utf8');
  } else {
    child.stdin?.end();
  }
  return { child, pid: child.pid ?? null };
}

/** Encerra o processo e toda a árvore de filhos. */
export function killProcessTree(pid: number | undefined | null): void {
  if (!pid) return;
  try {
    if (isWindows) {
      nodeSpawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => undefined);
    } else {
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        process.kill(pid, 'SIGTERM');
      }
      setTimeout(() => {
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {
          /* já encerrado */
        }
      }, 3000).unref();
    }
  } catch {
    /* processo já encerrado */
  }
}

/** Divide um stream em linhas (JSONL). */
export function onLines(stream: NodeJS.ReadableStream | null | undefined, cb: (line: string) => void): void {
  if (!stream) return;
  let buffer = '';
  stream.on('data', (chunk: Buffer | string) => {
    buffer += chunk.toString();
    let idx: number;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).replace(/\r$/, '');
      buffer = buffer.slice(idx + 1);
      if (line.trim()) cb(line);
    }
  });
  stream.on('end', () => {
    if (buffer.trim()) cb(buffer.trim());
    buffer = '';
  });
}

export function tryParseJson(line: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(line);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

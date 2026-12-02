import * as fs from 'node:fs';
import * as path from 'node:path';
import { redactObject, redactSecrets } from '@adc/security';

/** Log local em JSONL, rotacionado por dia, SEMPRE com redação de segredos (spec 7 — item 12). */
export class LocalLogger {
  private readonly dir: string;

  constructor(dataDir: string, private readonly echo = false) {
    this.dir = path.join(dataDir, 'logs');
    fs.mkdirSync(this.dir, { recursive: true });
    this.prune();
  }

  get directory(): string {
    return this.dir;
  }

  private file(): string {
    return path.join(this.dir, `agent-${new Date().toISOString().slice(0, 10)}.log`);
  }

  log(level: 'info' | 'warn' | 'error', message: string, meta?: Record<string, unknown>): void {
    const entry = { ts: new Date().toISOString(), level, message: redactSecrets(message), ...(meta ? { meta: redactObject(meta) } : {}) };
    try {
      fs.appendFileSync(this.file(), JSON.stringify(entry) + '\n', { mode: 0o600 });
    } catch {
      /* disco cheio/sem permissão não deve derrubar o agente */
    }
    if (this.echo) {
      // eslint-disable-next-line no-console
      console.log(`[${level}] ${entry.message}`);
    }
  }

  info(m: string, meta?: Record<string, unknown>) {
    this.log('info', m, meta);
  }
  warn(m: string, meta?: Record<string, unknown>) {
    this.log('warn', m, meta);
  }
  error(m: string, meta?: Record<string, unknown>) {
    this.log('error', m, meta);
  }

  /** Mantém 14 dias de logs. */
  private prune() {
    try {
      const cutoff = Date.now() - 14 * 86_400_000;
      for (const f of fs.readdirSync(this.dir)) {
        const full = path.join(this.dir, f);
        if (fs.statSync(full).mtimeMs < cutoff) fs.rmSync(full, { force: true });
      }
    } catch {
      /* ignora */
    }
  }
}

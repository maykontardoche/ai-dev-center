import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { DesktopHost } from './host';

export interface LocalProject {
  id: string;
  name: string;
  path: string;
  addedAt: string;
}

/** Pasta-mãe onde o painel pode criar/importar projetos (referenciada por ID, nunca por caminho). */
export interface WorkspaceRoot {
  id: string;
  path: string;
  addedAt: string;
}

export interface LocalSettings {
  /** Pedir confirmação local antes de QUALQUER tarefa que altere arquivos. */
  requireLocalConfirmForWrite: boolean;
  /** Permitir que o painel abra terminais neste computador. */
  allowRemoteTerminal: boolean;
  paused: boolean;
  closeToTray: boolean;
}

export interface StoredConfig {
  serverUrl: string | null;
  webUrl: string | null;
  deviceId: string | null;
  deviceName: string;
  userName: string | null;
  tokenEnc: string | null;
  tokenPlainFallback: boolean;
  tokenExpiresAt: string | null;
  projects: LocalProject[];
  roots: WorkspaceRoot[];
  settings: LocalSettings;
}

const DEFAULTS: StoredConfig = {
  serverUrl: null,
  webUrl: null,
  deviceId: null,
  deviceName: os.hostname(),
  userName: null,
  tokenEnc: null,
  tokenPlainFallback: false,
  tokenExpiresAt: null,
  projects: [],
  roots: [],
  settings: { requireLocalConfirmForWrite: false, allowRemoteTerminal: true, paused: false, closeToTray: true },
};

/** Lista opcional de servidores permitidos, definida no build corporativo (spec 7 — restringir endpoints). */
const ALLOWED_SERVERS = (process.env.ADC_ALLOWED_SERVERS ?? '')
  .split(',')
  .map((s) => s.trim().replace(/\/$/, ''))
  .filter(Boolean);

export function validateServerUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error('URL do servidor inválida.');
  }
  const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('Use HTTPS (HTTP só é aceito para localhost em desenvolvimento).');
  }
  const origin = url.origin;
  if (ALLOWED_SERVERS.length && !ALLOWED_SERVERS.includes(origin)) {
    throw new Error('Servidor não autorizado por este build corporativo do AI Dev Center.');
  }
  return origin;
}

export class ConfigStore {
  private readonly file: string;
  data: StoredConfig;

  constructor(private readonly host: DesktopHost) {
    fs.mkdirSync(host.dataDir, { recursive: true });
    this.file = path.join(host.dataDir, 'config.json');
    this.data = this.load();
  }

  private load(): StoredConfig {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<StoredConfig>;
      return { ...DEFAULTS, ...raw, settings: { ...DEFAULTS.settings, ...(raw.settings ?? {}) }, projects: raw.projects ?? [], roots: raw.roots ?? [] };
    } catch {
      return structuredClone(DEFAULTS);
    }
  }

  save(): void {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  getToken(): string | null {
    if (!this.data.tokenEnc) return null;
    try {
      return this.data.tokenPlainFallback ? Buffer.from(this.data.tokenEnc, 'base64').toString('utf8') : this.host.decrypt(this.data.tokenEnc);
    } catch {
      return null;
    }
  }

  setCredentials(token: string, expiresAt: string): void {
    if (this.host.canEncrypt()) {
      this.data.tokenEnc = this.host.encrypt(token);
      this.data.tokenPlainFallback = false;
    } else {
      // Modo CLI sem cofre do SO: arquivo com permissão restrita. Use o app Electron em produção.
      this.data.tokenEnc = Buffer.from(token, 'utf8').toString('base64');
      this.data.tokenPlainFallback = true;
    }
    this.data.tokenExpiresAt = expiresAt;
    this.save();
  }

  clearCredentials(): void {
    this.data.tokenEnc = null;
    this.data.tokenExpiresAt = null;
    this.data.deviceId = null;
    this.data.userName = null;
    this.save();
  }
}

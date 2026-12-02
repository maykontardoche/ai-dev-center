import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import * as os from 'node:os';
import * as path from 'node:path';
import { io, type Socket } from 'socket.io-client';
import {
  type AckResponse,
  type AgentInstallationReport,
  DEFAULT_ORG_POLICY,
  DeviceEvents,
  DeviceWelcomeSchema,
  type OrgPolicy,
  OrgPolicySchema,
  type PairingPollResponse,
  PairingPollResponseSchema,
  type PairingStartResponse,
  PairingStartResponseSchema,
  PROTOCOL_VERSION,
  ServerToDeviceEvents,
  SessionInputSchema,
  SessionOpenSchema,
  SessionRefSchema,
  SessionResizeSchema,
  type ShellProfile,
  WS_NAMESPACE_DEVICE,
} from '@adc/contracts';
import { AddWorkspaceRootSchema, CreateWorkspaceProjectSchema, ImportWorkspaceProjectSchema } from '@adc/contracts';
import { assertAuthorizableRoot } from '@adc/security';
import { listWorkspace, resolveInRoot, scaffoldProject } from './workspace';
import { AgentRegistry } from './agents';
import { gitInfo } from './git';
import type { DesktopHost } from './host';
import { LocalLogger } from './logger';
import { ConfigStore, type LocalProject, type LocalSettings, validateServerUrl } from './store';
import { TaskRunner, type TaskView } from './tasks';
import { TerminalManager, type TerminalView } from './terminal';

export type ConnectionState = 'unpaired' | 'pairing' | 'connecting' | 'connected' | 'disconnected' | 'revoked' | 'error';

export interface DesktopState {
  version: string;
  connection: ConnectionState;
  lastError: string | null;
  serverUrl: string | null;
  webUrl: string | null;
  deviceId: string | null;
  deviceName: string;
  userName: string | null;
  pairing: { userCode: string; verificationUrl: string; expiresAt: string } | null;
  settings: LocalSettings;
  policy: OrgPolicy;
  agents: AgentInstallationReport[];
  agentsDetectedAt: string | null;
  projects: LocalProject[];
  roots: Array<{ id: string; path: string; addedAt: string }>;
  tasks: { active: TaskView[]; recent: TaskView[] };
  terminals: TerminalView[];
  logsDir: string;
  hostname: string;
  os: string;
}

const HEARTBEAT_MS = 20_000;
const REDETECT_MS = 5 * 60_000;

export class DesktopAgent extends EventEmitter {
  readonly store: ConfigStore;
  readonly logger: LocalLogger;
  readonly registry = new AgentRegistry();
  readonly tasks: TaskRunner;
  readonly terminals: TerminalManager;

  private socket: Socket | null = null;
  private connection: ConnectionState = 'unpaired';
  private lastError: string | null = null;
  private policy: OrgPolicy = DEFAULT_ORG_POLICY;
  private pairing: (PairingStartResponse & { cancelled?: boolean }) | null = null;
  private heartbeatTimer?: NodeJS.Timeout;
  private redetectTimer?: NodeJS.Timeout;
  private stateTimer?: NodeJS.Timeout;
  private readonly startedAt = Date.now();
  private readonly outputBuffers = new Map<string, string>();
  private outputTimer?: NodeJS.Timeout;

  constructor(
    private readonly host: DesktopHost,
    readonly version: string,
    opts: { echoLogs?: boolean } = {},
  ) {
    super();
    this.store = new ConfigStore(host);
    this.logger = new LocalLogger(host.dataDir, opts.echoLogs);
    this.tasks = new TaskRunner({
      host,
      logger: this.logger,
      registry: this.registry,
      findProject: (id) => this.store.data.projects.find((p) => p.id === id),
      settings: () => this.store.data.settings,
      policy: () => this.policy,
      send: (event, payload) => this.send(event, payload),
    });
    this.terminals = new TerminalManager(this.registry, this.logger);
    this.tasks.on('changed', () => this.changed());
    this.terminals.on('changed', () => this.changed());
    this.terminals.on('data', (id: string, data: string) => this.bufferOutput(id, data));
    this.terminals.on('exit', (id: string, code: number) => this.send(DeviceEvents.sessionClosed, { sessionId: id, exitCode: code ?? null }));
  }

  // ------------------------------------------------------------ estado

  state(): DesktopState {
    const d = this.store.data;
    return {
      version: this.version,
      connection: this.connection,
      lastError: this.lastError,
      serverUrl: d.serverUrl,
      webUrl: d.webUrl,
      deviceId: d.deviceId,
      deviceName: d.deviceName,
      userName: d.userName,
      pairing: this.pairing ? { userCode: this.pairing.userCode, verificationUrl: this.pairing.verificationUrl, expiresAt: this.pairing.expiresAt } : null,
      settings: d.settings,
      policy: this.policy,
      agents: this.registry.list(),
      agentsDetectedAt: this.registry.lastDetectedAt?.toISOString() ?? null,
      projects: d.projects,
      roots: d.roots,
      tasks: this.tasks.views(),
      terminals: this.terminals.list(),
      logsDir: this.logger.directory,
      hostname: os.hostname(),
      os: `${os.type()} ${os.release()}`,
    };
  }

  private changed() {
    if (this.stateTimer) return;
    this.stateTimer = setTimeout(() => {
      this.stateTimer = undefined;
      this.emit('state', this.state());
    }, 120);
  }

  private setConnection(state: ConnectionState, error: string | null = null) {
    this.connection = state;
    this.lastError = error;
    this.changed();
  }

  // ------------------------------------------------------------ ciclo de vida

  async start(): Promise<void> {
    this.logger.info(`Desktop Agent ${this.version} iniciado (${this.host.kind})`);
    void this.detectAgents();
    this.redetectTimer = setInterval(() => void this.detectAgents(), REDETECT_MS);
    if (this.store.getToken() && this.store.data.serverUrl) this.connect();
    else this.setConnection('unpaired');
  }

  async shutdown(): Promise<void> {
    clearInterval(this.redetectTimer);
    clearInterval(this.heartbeatTimer);
    await this.tasks.stopAll('Desktop Agent encerrado');
    this.terminals.closeAll();
    this.socket?.disconnect();
  }

  // ------------------------------------------------------------ pareamento

  async startPairing(serverUrlRaw: string): Promise<void> {
    const serverUrl = validateServerUrl(serverUrlRaw);
    this.cancelPairing();
    this.setConnection('pairing');
    const res = await fetch(`${serverUrl}/api/v1/devices/pairing/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceName: this.store.data.deviceName, operatingSystem: `${os.type()} ${os.release()} (${os.arch()})`, desktopAgentVersion: this.version }),
    }).catch((err: unknown) => {
      throw new Error(`Não foi possível contatar o servidor: ${String(err instanceof Error ? err.message : err)}`);
    });
    if (!res.ok) throw new Error(`Servidor recusou o pareamento (${res.status}).`);
    const start = PairingStartResponseSchema.parse(await res.json());
    this.pairing = start;
    this.store.data.serverUrl = serverUrl;
    this.store.data.webUrl = new URL(start.verificationUrl).origin;
    this.store.save();
    this.logger.info('Pareamento iniciado', { serverUrl, userCode: start.userCode });
    this.changed();
    this.host.openExternal(start.verificationUrl);
    void this.pollPairing(serverUrl, start);
  }

  private async pollPairing(serverUrl: string, start: PairingStartResponse & { cancelled?: boolean }) {
    const deadline = new Date(start.expiresAt).getTime();
    while (!start.cancelled && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, start.intervalSec * 1000));
      if (start.cancelled) return;
      let result: PairingPollResponse;
      try {
        const res = await fetch(`${serverUrl}/api/v1/devices/pairing/poll`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pairingId: start.pairingId, pollSecret: start.pollSecret }),
        });
        if (!res.ok) continue;
        result = PairingPollResponseSchema.parse(await res.json());
      } catch {
        continue;
      }
      if (result.status === 'pending') continue;
      this.pairing = null;
      if (result.status === 'approved') {
        this.store.data.deviceId = result.deviceId;
        this.store.data.userName = result.user.name;
        this.store.setCredentials(result.deviceToken, result.tokenExpiresAt);
        this.logger.info('Dispositivo pareado', { deviceId: result.deviceId });
        this.host.notify('Dispositivo pareado', `Vinculado a ${result.user.name}.`);
        this.connect();
      } else {
        this.setConnection('unpaired', result.status === 'denied' ? 'Pareamento recusado no painel.' : 'Código de pareamento expirou.');
      }
      return;
    }
    if (!start.cancelled) {
      this.pairing = null;
      this.setConnection('unpaired', 'Código de pareamento expirou. Gere um novo.');
    }
  }

  cancelPairing() {
    if (this.pairing) this.pairing.cancelled = true;
    this.pairing = null;
    if (this.connection === 'pairing') this.setConnection('unpaired');
  }

  async unpair(): Promise<void> {
    await this.tasks.stopAll('Dispositivo desvinculado');
    this.terminals.closeAll();
    this.socket?.disconnect();
    this.socket = null;
    this.store.clearCredentials();
    this.logger.warn('Credenciais do dispositivo removidas localmente');
    this.setConnection('unpaired');
  }

  // ------------------------------------------------------------ conexão

  connect() {
    const token = this.store.getToken();
    const serverUrl = this.store.data.serverUrl;
    if (!token || !serverUrl) return this.setConnection('unpaired');
    this.socket?.removeAllListeners();
    this.socket?.disconnect();
    this.setConnection('connecting');

    const socket = io(`${serverUrl}${WS_NAMESPACE_DEVICE}`, {
      auth: { token, protocolVersion: PROTOCOL_VERSION },
      transports: ['websocket'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 30_000,
      randomizationFactor: 0.5,
      timeout: 15_000,
    });
    this.socket = socket;

    socket.on('connect', () => {
      this.setConnection('connected');
      this.logger.info('Conectado ao servidor');
      this.send(DeviceEvents.taskSync, { running: this.tasks.activeIds() });
      void this.syncProjects();
      void this.detectAgents();
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = setInterval(() => this.heartbeat(), HEARTBEAT_MS);
      this.heartbeat();
    });

    socket.on('disconnect', (reason) => {
      clearInterval(this.heartbeatTimer);
      if (this.connection === 'revoked') return;
      this.setConnection('disconnected', reason === 'io server disconnect' ? 'Conexão encerrada pelo servidor.' : null);
      this.logger.warn('Desconectado do servidor', { reason });
      // Processos locais continuam rodando; a reconexão é automática.
      if (reason === 'io server disconnect') setTimeout(() => this.socket === socket && socket.connect(), 5000);
    });

    socket.on('connect_error', (err) => {
      const code = err.message;
      if (['REVOKED', 'USER_BLOCKED', 'TOKEN_EXPIRED', 'UNAUTHORIZED'].includes(code)) {
        void this.handleRevoked(
          code === 'TOKEN_EXPIRED' ? 'O token do dispositivo expirou. Pareie novamente.' : code === 'USER_BLOCKED' ? 'Usuário bloqueado.' : 'Este dispositivo foi revogado ou não é mais reconhecido. Pareie novamente.',
        );
      } else if (code === 'PROTOCOL_MISMATCH') {
        socket.disconnect();
        this.setConnection('error', 'Versão do protocolo incompatível: atualize o AI Dev Center Desktop.');
      } else {
        this.setConnection('disconnected', `Sem conexão com o servidor (${code}). Tentando novamente…`);
      }
    });

    socket.on(ServerToDeviceEvents.welcome, (raw: unknown) => {
      const w = DeviceWelcomeSchema.safeParse(raw);
      if (!w.success) return;
      this.policy = w.data.policy;
      this.store.data.deviceId = w.data.deviceId;
      this.store.data.userName = w.data.user.name;
      if (w.data.rotatedToken) {
        this.store.setCredentials(w.data.rotatedToken.token, w.data.rotatedToken.expiresAt);
        socket.auth = { token: w.data.rotatedToken.token, protocolVersion: PROTOCOL_VERSION };
        this.logger.info('Token do dispositivo rotacionado');
      } else {
        this.store.save();
      }
      this.changed();
    });

    socket.on(ServerToDeviceEvents.policyUpdate, (raw: unknown) => {
      const p = OrgPolicySchema.safeParse(raw);
      if (p.success) {
        this.policy = p.data;
        this.changed();
      }
    });

    socket.on(ServerToDeviceEvents.revoked, (raw: { reason?: string }) => void this.handleRevoked(raw?.reason ?? 'Dispositivo revogado.'));
    socket.on(ServerToDeviceEvents.detectAgents, () => void this.detectAgents());
    socket.on(ServerToDeviceEvents.addProjectRequest, () => void this.addProjectInteractive().catch((e) => this.logger.warn(String(e))));
    socket.on('project.forget', (raw: { projectId?: string }) => {
      if (typeof raw?.projectId === 'string') this.removeProject(raw.projectId, false);
    });

    // ---- Workspace: projetos criados/importados pelo navegador ----
    const reply = (ack: ((r: AckResponse) => void) | undefined, fn: () => Promise<unknown> | unknown) =>
      Promise.resolve()
        .then(fn)
        .then((data) => ack?.({ ok: true, data }))
        .catch((err: unknown) => ack?.({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    socket.on(ServerToDeviceEvents.workspaceList, (_raw: unknown, ack?: (r: AckResponse) => void) => {
      void reply(ack, () => listWorkspace(this.store.data.roots, this.store.data.projects, os.homedir()));
    });
    socket.on(ServerToDeviceEvents.workspaceAddRoot, (raw: unknown, ack?: (r: AckResponse) => void) => {
      const p = AddWorkspaceRootSchema.safeParse(raw ?? {});
      void reply(ack, () => this.addRoot(p.success ? p.data.path : undefined, true));
    });
    socket.on(ServerToDeviceEvents.workspaceCreateProject, (raw: unknown, ack?: (r: AckResponse) => void) => {
      void reply(ack, async () => {
        const input = CreateWorkspaceProjectSchema.parse(raw);
        const root = this.store.data.roots.find((r) => r.id === input.rootId);
        if (!root) throw new Error('Pasta de trabalho não encontrada neste computador.');
        const target = resolveInRoot(root, input.name);
        await scaffoldProject(target, input.template, input.description ?? '', input.gitInit);
        const project = await this.addProject(target);
        this.logger.info('Projeto criado pelo painel', { name: input.name, template: input.template });
        this.host.notify('Projeto criado', `${input.name} em ${root.path}`);
        return { projectId: project.id, name: project.name };
      });
    });
    socket.on(ServerToDeviceEvents.workspaceImportProject, (raw: unknown, ack?: (r: AckResponse) => void) => {
      void reply(ack, async () => {
        const input = ImportWorkspaceProjectSchema.parse(raw);
        const root = this.store.data.roots.find((r) => r.id === input.rootId);
        if (!root) throw new Error('Pasta de trabalho não encontrada neste computador.');
        const project = await this.addProject(resolveInRoot(root, input.folder));
        return { projectId: project.id, name: project.name };
      });
    });

    socket.on(ServerToDeviceEvents.taskDispatch, (raw: unknown, ack?: (r: AckResponse) => void) => {
      void this.tasks.handleDispatch(raw).then((r) => ack?.(r));
    });
    socket.on(ServerToDeviceEvents.taskCancel, (raw: { taskId?: string }) => {
      if (typeof raw?.taskId === 'string') void this.tasks.cancel(raw.taskId);
    });

    socket.on(ServerToDeviceEvents.sessionOpen, (raw: unknown, ack?: (r: AckResponse) => void) => {
      ack?.(this.openRemoteSession(raw));
    });
    socket.on(ServerToDeviceEvents.sessionInput, (raw: unknown) => {
      const p = SessionInputSchema.safeParse(raw);
      if (p.success) this.terminals.write(p.data.sessionId, p.data.data);
    });
    socket.on(ServerToDeviceEvents.sessionResize, (raw: unknown) => {
      const p = SessionResizeSchema.safeParse(raw);
      if (p.success) this.terminals.resize(p.data.sessionId, p.data.cols, p.data.rows);
    });
    socket.on(ServerToDeviceEvents.sessionClose, (raw: unknown) => {
      const p = SessionRefSchema.safeParse(raw);
      if (p.success) this.terminals.close(p.data.sessionId);
    });
    socket.on(ServerToDeviceEvents.sessionReplay, (raw: unknown) => {
      const p = SessionRefSchema.safeParse(raw);
      if (!p.success) return;
      const buffer = this.terminals.buffer(p.data.sessionId);
      if (buffer !== null) this.send(DeviceEvents.sessionOutput, { sessionId: p.data.sessionId, data: buffer.slice(-200_000), replay: true });
      else this.send(DeviceEvents.sessionClosed, { sessionId: p.data.sessionId, exitCode: null, reason: 'Sessão não existe mais neste computador.' });
    });
  }

  private async handleRevoked(reason: string) {
    if (this.connection === 'revoked') return;
    this.logger.warn('Dispositivo revogado/não autorizado', { reason });
    this.connection = 'revoked';
    await this.tasks.stopAll('Dispositivo revogado');
    this.terminals.closeAll();
    this.socket?.removeAllListeners();
    this.socket?.disconnect();
    this.socket = null;
    this.store.clearCredentials();
    this.setConnection('revoked', reason);
    this.host.notify('AI Dev Center', reason);
  }

  private send(event: string, payload: unknown) {
    // socket.io-client mantém um buffer de envio enquanto desconectado e reenvia ao reconectar.
    this.socket?.emit(event, payload);
  }

  private heartbeat() {
    this.send(DeviceEvents.heartbeat, {
      desktopAgentVersion: this.version,
      uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
      paused: this.store.data.settings.paused,
      activeTasks: this.tasks.activeIds(),
      activeSessions: this.terminals.ids(),
    });
  }

  // ------------------------------------------------------------ agentes

  async detectAgents(): Promise<AgentInstallationReport[]> {
    const reports = await this.registry.detectAll();
    if (this.socket?.connected) this.send(DeviceEvents.agentsDetected, { agents: reports });
    this.changed();
    return reports;
  }

  // ------------------------------------------------------------ projetos

  async addProjectInteractive(): Promise<LocalProject | null> {
    const dir = await this.host.pickFolder();
    if (!dir) return null;
    return this.addProject(dir);
  }

  async addProject(dir: string): Promise<LocalProject> {
    const real = assertAuthorizableRoot(dir);
    const existing = this.store.data.projects.find((p) => p.path.toLowerCase() === real.toLowerCase());
    if (existing) return existing;
    const project: LocalProject = { id: randomUUID(), name: path.basename(real), path: real, addedAt: new Date().toISOString() };
    this.store.data.projects.push(project);
    this.store.save();
    this.logger.info('Diretório autorizado', { project: project.name });
    await this.upsertProject(project);
    this.changed();
    return project;
  }

  /**
   * Autoriza uma pasta de trabalho. Quando o pedido vem do painel (`remote`), exige confirmação
   * explícita NESTE computador — o servidor sozinho nunca amplia o acesso.
   */
  async addRoot(requestedPath: string | undefined, remote: boolean): Promise<{ id: string; name: string }> {
    let dir = requestedPath?.trim() || null;
    if (!dir) {
      dir = await this.host.pickFolder();
      if (!dir) throw new Error('Nenhuma pasta selecionada no computador.');
    } else if (remote) {
      const ok = await this.host.confirm({
        title: 'Autorizar pasta de trabalho',
        message: `O painel do AI Dev Center pediu acesso a:\n${dir}`,
        detail: 'Projetos poderão ser criados e importados dentro desta pasta pelo navegador, e os agentes poderão trabalhar neles. Permitir?',
        confirmLabel: 'Autorizar pasta',
      });
      if (!ok) throw new Error('Autorização recusada no computador do usuário.');
    }
    const real = assertAuthorizableRoot(dir);
    const existing = this.store.data.roots.find((r) => r.path.toLowerCase() === real.toLowerCase());
    if (existing) return { id: existing.id, name: path.basename(existing.path) };
    const root = { id: randomUUID(), path: real, addedAt: new Date().toISOString() };
    this.store.data.roots.push(root);
    this.store.save();
    this.logger.info('Pasta de trabalho autorizada', { path: real });
    this.changed();
    return { id: root.id, name: path.basename(real) };
  }

  removeRoot(id: string) {
    this.store.data.roots = this.store.data.roots.filter((r) => r.id !== id);
    this.store.save();
    this.changed();
  }

  removeProject(id: string, notifyServer = true) {
    const before = this.store.data.projects.length;
    this.store.data.projects = this.store.data.projects.filter((p) => p.id !== id);
    if (this.store.data.projects.length === before) return;
    this.store.save();
    if (notifyServer) this.send(DeviceEvents.projectRemoved, { projectId: id });
    this.logger.info('Autorização de diretório removida', { projectId: id });
    this.changed();
  }

  private async upsertProject(p: LocalProject) {
    const info = await gitInfo(p.path);
    this.send(DeviceEvents.projectUpsert, {
      projectId: p.id,
      name: p.name,
      localPathDisplay: p.path.replace(os.homedir(), '~'),
      isGitRepo: info.isGitRepo,
      repositoryUrl: info.repositoryUrl,
      currentBranch: info.currentBranch,
      defaultBranch: info.defaultBranch,
    });
  }

  private async syncProjects() {
    for (const p of this.store.data.projects) await this.upsertProject(p).catch(() => undefined);
  }

  // ------------------------------------------------------------ controles do usuário

  updateSettings(partial: Partial<LocalSettings>) {
    this.store.data.settings = { ...this.store.data.settings, ...partial };
    this.store.save();
    if ('paused' in partial) {
      this.logger.info(partial.paused ? 'Agente pausado pelo usuário' : 'Agente retomado pelo usuário');
      this.heartbeat();
    }
    this.changed();
  }

  setDeviceName(name: string) {
    this.store.data.deviceName = name.trim().slice(0, 120) || os.hostname();
    this.store.save();
    this.changed();
  }

  /** Botão de emergência (spec 7 — item 15): encerra tudo que foi iniciado remotamente e pausa. */
  async emergencyStop(): Promise<void> {
    const stoppedTasks = await this.tasks.stopAll('Parada de emergência acionada pelo usuário');
    const stoppedSessions = this.terminals.list().filter((t) => t.origin === 'remote').map((t) => t.sessionId);
    for (const id of stoppedSessions) this.terminals.close(id);
    await this.registry.stopAll('Parada de emergência');
    this.updateSettings({ paused: true });
    this.send(DeviceEvents.emergencyStop, { stoppedTasks, stoppedSessions });
    this.logger.warn('PARADA DE EMERGÊNCIA', { stoppedTasks, stoppedSessions });
    this.host.notify('Parada de emergência', `${stoppedTasks.length} tarefa(s) e ${stoppedSessions.length} sessão(ões) encerradas. Agente pausado.`);
  }

  // ------------------------------------------------------------ terminais

  private openRemoteSession(raw: unknown): AckResponse {
    const p = SessionOpenSchema.safeParse(raw);
    if (!p.success) return { ok: false, error: 'INVALID_PAYLOAD' };
    if (!this.policy.allowRemoteTerminal || !this.store.data.settings.allowRemoteTerminal) return { ok: false, error: 'Terminal remoto desabilitado neste computador.' };
    if (this.store.data.settings.paused) return { ok: false, error: 'Desktop Agent pausado.' };
    const project = this.store.data.projects.find((x) => x.id === p.data.projectId);
    if (!project) return { ok: false, error: 'Projeto não autorizado neste computador.' };
    try {
      const view = this.terminals.open(p.data, project, 'remote');
      this.send(DeviceEvents.sessionOpened, { sessionId: view.sessionId, pid: view.pid });
      return { ok: true, data: { pid: view.pid } };
    } catch (err) {
      return { ok: false, error: String(err instanceof Error ? err.message : err) };
    }
  }

  openLocalSession(projectId: string, shell: ShellProfile, cols = 120, rows = 32): TerminalView {
    const project = this.store.data.projects.find((x) => x.id === projectId);
    if (!project) throw new Error('Projeto não autorizado.');
    return this.terminals.open({ sessionId: `local-${randomUUID()}`, projectId, shell, cols, rows }, project, 'local');
  }

  private bufferOutput(sessionId: string, data: string) {
    this.emit('terminal-data', sessionId, data);
    if (sessionId.startsWith('local-')) return; // sessões locais não saem do computador
    this.outputBuffers.set(sessionId, (this.outputBuffers.get(sessionId) ?? '') + data);
    if (!this.outputTimer) {
      this.outputTimer = setTimeout(() => {
        this.outputTimer = undefined;
        for (const [id, chunk] of this.outputBuffers) this.send(DeviceEvents.sessionOutput, { sessionId: id, data: chunk.slice(-200_000) });
        this.outputBuffers.clear();
      }, 16);
    }
  }
}

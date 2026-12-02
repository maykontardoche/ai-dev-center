import * as path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, safeStorage, shell, Tray } from 'electron';
import { ShellProfileSchema } from '@adc/contracts';
import { DesktopAgent } from '../core/agent';
import type { DesktopHost } from '../core/host';

const VERSION = app.getVersion();
let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

const host: DesktopHost = {
  kind: 'electron',
  dataDir: app.getPath('userData'),
  async confirm({ title, message, detail, confirmLabel }) {
    const owner = win && !win.isDestroyed() ? win : undefined;
    if (owner) {
      owner.show();
      owner.focus();
    }
    const opts = {
      type: 'warning' as const,
      title,
      message,
      detail,
      buttons: [confirmLabel ?? 'Permitir', 'Recusar'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    };
    const res = owner ? await dialog.showMessageBox(owner, opts) : await dialog.showMessageBox(opts);
    return res.response === 0;
  },
  async pickFolder() {
    const owner = win && !win.isDestroyed() ? win : undefined;
    if (owner) {
      owner.show();
      owner.focus();
    }
    const opts = { title: 'Autorizar pasta de projeto', properties: ['openDirectory' as const], buttonLabel: 'Autorizar esta pasta' };
    const res = owner ? await dialog.showOpenDialog(owner, opts) : await dialog.showOpenDialog(opts);
    return res.canceled ? null : res.filePaths[0] ?? null;
  },
  notify(title, body) {
    if (Notification.isSupported()) new Notification({ title, body, silent: false }).show();
  },
  openExternal(url) {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  },
  canEncrypt: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plain) => safeStorage.encryptString(plain).toString('base64'),
  decrypt: (cipher) => safeStorage.decryptString(Buffer.from(cipher, 'base64')),
};

const agent = new DesktopAgent(host, VERSION);

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 900,
    minHeight: 600,
    title: 'AI Dev Center',
    backgroundColor: '#07080d',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });
  void win.loadFile(path.join(__dirname, '../../renderer/index.html'));
  win.once('ready-to-show', () => win?.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    host.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', (e) => {
    // Fechar a janela NÃO encerra tarefas (spec 18): o agente continua na bandeja.
    if (!quitting && agent.store.data.settings.closeToTray) {
      e.preventDefault();
      win?.hide();
    }
  });
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, '../../assets/tray.png'));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip('AI Dev Center');
  const refresh = () => {
    const s = agent.state();
    const status = s.connection === 'connected' ? (s.settings.paused ? '⏸ Pausado' : '● Conectado') : s.connection === 'connecting' ? '… Conectando' : '○ Desconectado';
    tray?.setContextMenu(
      Menu.buildFromTemplate([
        { label: `AI Dev Center — ${status}`, enabled: false },
        { label: `${s.tasks.active.length} tarefa(s) em execução`, enabled: false },
        { type: 'separator' },
        { label: 'Abrir painel local', click: () => (win ? win.show() : createWindow()) },
        { label: s.settings.paused ? 'Retomar agente' : 'Pausar agente', click: () => agent.updateSettings({ paused: !s.settings.paused }) },
        { label: '⛔ Parada de emergência', click: () => void agent.emergencyStop() },
        { type: 'separator' },
        {
          label: 'Sair (encerra tarefas locais)',
          click: () => {
            quitting = true;
            app.quit();
          },
        },
      ]),
    );
  };
  agent.on('state', refresh);
  refresh();
  tray.on('click', () => win?.show());
}

function registerIpc() {
  const safe = <T extends unknown[]>(fn: (...args: T) => unknown) =>
    async (_e: Electron.IpcMainInvokeEvent, ...args: T) => {
      try {
        return { ok: true, data: await fn(...args) };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    };

  ipcMain.handle('adc:state', safe(() => agent.state()));
  ipcMain.handle('adc:pair', safe((url: string) => agent.startPairing(String(url))));
  ipcMain.handle('adc:cancel-pairing', safe(() => agent.cancelPairing()));
  ipcMain.handle('adc:unpair', safe(async () => {
    const ok = await host.confirm({ title: 'Desvincular dispositivo', message: 'Remover as credenciais deste computador?', detail: 'Tarefas em execução serão encerradas. Será necessário parear novamente.', confirmLabel: 'Desvincular' });
    if (ok) await agent.unpair();
    return ok;
  }));
  ipcMain.handle('adc:reconnect', safe(() => agent.connect()));
  ipcMain.handle('adc:detect', safe(() => agent.detectAgents()));
  ipcMain.handle('adc:add-project', safe(() => agent.addProjectInteractive()));
  ipcMain.handle('adc:remove-project', safe((id: string) => agent.removeProject(String(id))));
  ipcMain.handle('adc:add-root', safe(() => agent.addRoot(undefined, false)));
  ipcMain.handle('adc:remove-root', safe((id: string) => agent.removeRoot(String(id))));
  ipcMain.handle('adc:settings', safe((partial: Record<string, unknown>) => {
    const allowed: Record<string, boolean> = {};
    for (const k of ['requireLocalConfirmForWrite', 'allowRemoteTerminal', 'paused', 'closeToTray']) {
      if (typeof partial?.[k] === 'boolean') allowed[k] = partial[k] as boolean;
    }
    agent.updateSettings(allowed);
  }));
  ipcMain.handle('adc:device-name', safe((name: string) => agent.setDeviceName(String(name))));
  ipcMain.handle('adc:emergency-stop', safe(() => agent.emergencyStop()));
  ipcMain.handle('adc:cancel-task', safe((id: string) => agent.tasks.cancel(String(id), 'Cancelada no computador do usuário')));
  ipcMain.handle('adc:open-web', safe(() => {
    const web = agent.state().webUrl;
    if (web) host.openExternal(web);
  }));
  ipcMain.handle('adc:open-logs', safe(() => shell.openPath(agent.logger.directory)));
  ipcMain.handle('adc:term-open', safe((projectId: string, shellName: string) => agent.openLocalSession(String(projectId), ShellProfileSchema.parse(shellName))));
  ipcMain.handle('adc:term-buffer', safe((id: string) => agent.terminals.buffer(String(id))));
  ipcMain.handle('adc:term-close', safe((id: string) => agent.terminals.close(String(id))));
  ipcMain.on('adc:term-input', (_e, id: string, data: string) => agent.terminals.write(String(id), String(data)));
  ipcMain.on('adc:term-resize', (_e, id: string, cols: number, rows: number) => agent.terminals.resize(String(id), Number(cols), Number(rows)));

  agent.on('state', (s) => win?.webContents.send('adc:state', s));
  agent.on('terminal-data', (id: string, data: string) => win?.webContents.send('adc:term-data', id, data));
  agent.tasks.on('task-event', (taskId: string, e: unknown) => win?.webContents.send('adc:task-event', taskId, e));
}

async function setupAutoUpdate() {
  if (!app.isPackaged) return;
  try {
    // Atualizações assinadas: electron-updater valida a assinatura (verifyUpdateCodeSignature).
    const { autoUpdater } = await import('electron-updater');
    autoUpdater.autoInstallOnAppQuit = true;
    await autoUpdater.checkForUpdatesAndNotify();
  } catch (err) {
    agent.logger.warn('Falha ao verificar atualizações', { error: String(err) });
  }
}

app.on('second-instance', () => {
  win?.show();
  win?.focus();
});

app.whenReady().then(async () => {
  app.setAppUserModelId('br.com.empresa.aidevcenter');
  registerIpc();
  createWindow();
  createTray();
  await agent.start();
  void setupAutoUpdate();
});

app.on('before-quit', () => {
  quitting = true;
});

app.on('will-quit', (e) => {
  e.preventDefault();
  void agent.shutdown().finally(() => app.exit(0));
});

app.on('window-all-closed', () => {
  /* mantém na bandeja */
});

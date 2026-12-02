import { contextBridge, ipcRenderer } from 'electron';

/** API mínima exposta ao renderer (contextIsolation + sandbox). Nada de Node no renderer. */
const api = {
  state: () => ipcRenderer.invoke('adc:state'),
  pair: (url: string) => ipcRenderer.invoke('adc:pair', url),
  cancelPairing: () => ipcRenderer.invoke('adc:cancel-pairing'),
  unpair: () => ipcRenderer.invoke('adc:unpair'),
  reconnect: () => ipcRenderer.invoke('adc:reconnect'),
  detect: () => ipcRenderer.invoke('adc:detect'),
  addProject: () => ipcRenderer.invoke('adc:add-project'),
  removeProject: (id: string) => ipcRenderer.invoke('adc:remove-project', id),
  addRoot: () => ipcRenderer.invoke('adc:add-root'),
  removeRoot: (id: string) => ipcRenderer.invoke('adc:remove-root', id),
  settings: (partial: Record<string, boolean>) => ipcRenderer.invoke('adc:settings', partial),
  deviceName: (name: string) => ipcRenderer.invoke('adc:device-name', name),
  emergencyStop: () => ipcRenderer.invoke('adc:emergency-stop'),
  cancelTask: (id: string) => ipcRenderer.invoke('adc:cancel-task', id),
  openWeb: () => ipcRenderer.invoke('adc:open-web'),
  openLogs: () => ipcRenderer.invoke('adc:open-logs'),
  termOpen: (projectId: string, shell: string) => ipcRenderer.invoke('adc:term-open', projectId, shell),
  termBuffer: (id: string) => ipcRenderer.invoke('adc:term-buffer', id),
  termClose: (id: string) => ipcRenderer.invoke('adc:term-close', id),
  termInput: (id: string, data: string) => ipcRenderer.send('adc:term-input', id, data),
  termResize: (id: string, cols: number, rows: number) => ipcRenderer.send('adc:term-resize', id, cols, rows),
  onState: (cb: (s: unknown) => void) => {
    const h = (_: unknown, s: unknown) => cb(s);
    ipcRenderer.on('adc:state', h);
    return () => ipcRenderer.removeListener('adc:state', h);
  },
  onTermData: (cb: (id: string, data: string) => void) => {
    const h = (_: unknown, id: string, data: string) => cb(id, data);
    ipcRenderer.on('adc:term-data', h);
    return () => ipcRenderer.removeListener('adc:term-data', h);
  },
  onTaskEvent: (cb: (taskId: string, e: unknown) => void) => {
    const h = (_: unknown, id: string, e: unknown) => cb(id, e);
    ipcRenderer.on('adc:task-event', h);
    return () => ipcRenderer.removeListener('adc:task-event', h);
  },
};

contextBridge.exposeInMainWorld('adc', api);

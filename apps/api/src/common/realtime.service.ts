import { Injectable, Logger } from '@nestjs/common';
import type { Namespace } from 'socket.io';
import type { AckResponse } from '@adc/contracts';

/**
 * Ponto único para emitir eventos em tempo real. Os gateways registram os namespaces;
 * serviços de domínio só dependem deste serviço (evita dependência circular).
 *
 * Presença é mantida em memória (instância única). Para múltiplas instâncias da API,
 * usar @socket.io/redis-adapter + presença em Redis (ver docs/architecture).
 */
@Injectable()
export class RealtimeService {
  private readonly logger = new Logger('Realtime');
  private deviceNs?: Namespace;
  private webNs?: Namespace;
  /** deviceId → socketId ativo */
  private readonly deviceSockets = new Map<string, string>();

  registerDeviceNamespace(ns: Namespace) {
    this.deviceNs = ns;
  }

  registerWebNamespace(ns: Namespace) {
    this.webNs = ns;
  }

  setDeviceSocket(deviceId: string, socketId: string | null) {
    if (socketId) this.deviceSockets.set(deviceId, socketId);
    else this.deviceSockets.delete(deviceId);
  }

  getDeviceSocketId(deviceId: string): string | undefined {
    return this.deviceSockets.get(deviceId);
  }

  isDeviceOnline(deviceId: string): boolean {
    const socketId = this.deviceSockets.get(deviceId);
    return Boolean(socketId && this.deviceNs?.sockets.get(socketId)?.connected);
  }

  onlineDeviceCount(): number {
    return [...this.deviceSockets.keys()].filter((id) => this.isDeviceOnline(id)).length;
  }

  toUser(userId: string, event: string, payload: unknown) {
    this.webNs?.to(`user:${userId}`).emit(event, payload);
  }

  toAdmins(event: string, payload: unknown) {
    this.webNs?.to('admins').emit(event, payload);
  }

  toDevice(deviceId: string, event: string, payload: unknown): boolean {
    const socketId = this.deviceSockets.get(deviceId);
    const socket = socketId ? this.deviceNs?.sockets.get(socketId) : undefined;
    if (!socket?.connected) return false;
    socket.emit(event, payload);
    return true;
  }

  async toDeviceWithAck(deviceId: string, event: string, payload: unknown, timeoutMs = 15_000): Promise<AckResponse> {
    const socketId = this.deviceSockets.get(deviceId);
    const socket = socketId ? this.deviceNs?.sockets.get(socketId) : undefined;
    if (!socket?.connected) return { ok: false, error: 'DEVICE_OFFLINE' };
    try {
      const res = (await socket.timeout(timeoutMs).emitWithAck(event, payload)) as AckResponse;
      return res && typeof res === 'object' ? res : { ok: false, error: 'INVALID_ACK' };
    } catch {
      return { ok: false, error: 'ACK_TIMEOUT' };
    }
  }

  disconnectDevice(deviceId: string, event?: string, payload?: unknown) {
    const socketId = this.deviceSockets.get(deviceId);
    const socket = socketId ? this.deviceNs?.sockets.get(socketId) : undefined;
    if (socket) {
      if (event) socket.emit(event, payload);
      setTimeout(() => socket.disconnect(true), 250);
    }
    this.deviceSockets.delete(deviceId);
  }

  disconnectUserWeb(userId: string) {
    this.webNs?.in(`user:${userId}`).disconnectSockets(true);
  }

  disconnectWebSession(sessionId: string) {
    this.webNs?.in(`sess:${sessionId}`).disconnectSockets(true);
  }

  notify(userId: string, level: 'info' | 'success' | 'warning' | 'error', title: string, message: string, link?: string) {
    this.toUser(userId, 'notification', { level, title, message, link, ts: new Date().toISOString() });
  }

  get log() {
    return this.logger;
  }
}
